/**
 * Read-only POP3 over TLS. There is deliberately no command to delete, and
 * servers that say they delete mail once it is fetched are refused.
 *
 * POP shows the mailbox as it was at login, so every check is a new connection.
 */
import { Readable } from 'node:stream';
import tls, { type TLSSocket } from 'node:tls';
import type { MailboxSecret } from '@mailbridge/core/validate';
import { connectError, findServer, header, type SourceOptions } from './connect.ts';
import { SyncError } from './errors.ts';
import type { MessageInfo, Source } from './source.ts';

/** The server is untrusted: nothing we keep in memory may grow without a limit. */
const MAX_MESSAGES = 50_000;
const MAX_LINE = 4096;
const KEEP_HEADER = 64 * 1024;
const MAX_HEADER = 64 * 2 ** 20; // read and thrown away beyond KEEP_HEADER
const COMMAND_MS = 120_000;
const IDLE_MS = 150_000; // longer than a delivery to Gmail may take, because we don't read meanwhile
/** Commands sent ahead, if the server allows it. */
const PIPELINE = 20;
/** A message without any date counts as new: a rare duplicate beats a lost message. */
const NO_DATE = new Date(8.64e15);

const lost = () => new SyncError('service', 'connection_lost');
const unsupported = () => new SyncError('service', 'pop_not_supported');

/** Reads from the socket only as fast as we use it, so a server can't fill our memory. */
class Wire {
  readonly socket: TLSSocket;
  private buf: Buffer = Buffer.alloc(0);
  private wake: () => void = () => {};
  constructor(socket: TLSSocket) {
    this.socket = socket;
    for (const e of ['readable', 'end', 'close', 'error']) socket.on(e, () => this.wake());
    socket.setTimeout(IDLE_MS, () => socket.destroy());
  }
  private async pull(): Promise<Buffer> {
    for (;;) {
      const c = this.socket.read() as Buffer | null;
      if (c?.length) return c;
      if (this.socket.destroyed || this.socket.readableEnded) throw lost();
      await new Promise<void>((r) => { this.wake = r; });
    }
  }
  /** Everything except message bodies must be finished in time. Dripping one byte a minute isn't enough to keep us. */
  async within<T>(fn: () => Promise<T>): Promise<T> {
    const t = setTimeout(() => this.socket.destroy(), COMMAND_MS);
    try { return await fn(); } finally { clearTimeout(t); }
  }
  async line(): Promise<string> {
    let end: number;
    while ((end = this.buf.indexOf(10)) < 0) {
      if (this.buf.length > MAX_LINE) throw unsupported();
      this.buf = Buffer.concat([this.buf, await this.pull()]);
    }
    if (end > MAX_LINE) throw unsupported();
    const out = this.buf.toString('latin1', 0, end).replace(/\r$/, '');
    this.buf = this.buf.subarray(end + 1);
    return out;
  }
  send(...commands: string[]): void {
    if (commands.some((c) => /[\r\n]/.test(c))) throw unsupported();
    this.socket.write(commands.map((c) => `${c}\r\n`).join(''));
  }
  /** The text after +OK, or an error that carries the server's text for classifying. Never log that text. */
  async answer(): Promise<{ ok: boolean; text: string }> {
    const l = await this.line();
    if (/^\+OK/i.test(l)) return { ok: true, text: l.slice(3).trim() };
    if (/^-ERR/i.test(l)) return { ok: false, text: l.slice(4).trim() };
    throw unsupported();
  }
  async ask(command: string) { this.send(command); return this.answer(); }
  async lines(max: number): Promise<string[]> {
    const out: string[] = [];
    for (let l; (l = await this.line()) !== '.';) {
      if (out.length >= max) throw unsupported();
      out.push(l.startsWith('.') ? l.slice(1) : l);
    }
    return out;
  }
  /** A message, byte for byte. Lines that start with a dot arrive with an extra one, and a lone dot ends it. */
  async* message(): AsyncGenerator<Buffer> {
    let b = this.buf; this.buf = Buffer.alloc(0);
    const more = async () => { b = b.length ? Buffer.concat([b, await this.pull()]) : await this.pull(); };
    for (let lineStart = true; ;) {
      if (lineStart) {
        while (b.length < 3 && (b.length === 0 || b[0] === 46)) await more();
        if (b[0] === 46) {
          if (b[1] === 13 && b[2] === 10) { this.buf = b.subarray(3); return; }
          b = b.subarray(1);
        }
        lineStart = false;
      }
      const dot = b.indexOf('\r\n.');
      if (dot >= 0) { yield b.subarray(0, dot + 2); b = b.subarray(dot + 2); lineStart = true; continue; }
      // The end of this piece may be the first half of "\r\n."
      const held = b.at(-1) === 13 ? 1 : b.at(-1) === 10 && b.at(-2) === 13 ? 2 : 0;
      if (b.length > held) yield b.subarray(0, b.length - held);
      b = b.subarray(b.length - held);
      await more();
    }
  }
}

/** Only a clearly refused password may count as one, or a busy server would make people type it again. */
export function loginError(text: string): SyncError {
  if (/^\[AUTH\]/i.test(text)) return new SyncError('login', 'login_refused');
  if (/^\[(IN-USE|LOGIN-DELAY|SYS\/)/i.test(text) || /\b(in use|locked by|lock(ed)? (the )?(mailbox|maildrop)|(mailbox|maildrop) (is )?(locked|busy)|too many|too (often|frequent\w*)|temporar\w+)\b/i.test(text)) {
    return new SyncError('service', 'mailbox_busy');
  }
  return new SyncError('login', 'login_refused');
}

/** When it reached the mailbox, as far as the headers tell. The newest Received line comes first. */
export function receivedAt(head: string): Date {
  for (const text of [header(head, 'received').split(';').at(-1), header(head, 'date')]) {
    const d = new Date(text || NaN);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return NO_DATE;
}

export async function openPop(o: SourceOptions, secret: MailboxSecret, signal: AbortSignal): Promise<Source> {
  const target = await findServer(secret.host, o);
  if (signal.aborted) throw new SyncError('service', 'stopped');
  const socket = tls.connect({
    host: target.address, servername: target.host, port: o.testOverride?.popPort ?? o.testOverride?.port ?? secret.port,
    minVersion: 'TLSv1.2', rejectUnauthorized: true, ...o.testOverride?.tls,
  });
  const abort = () => { socket.destroy(); };
  signal.addEventListener('abort', abort, { once: true });
  const end = () => { signal.removeEventListener('abort', abort); socket.destroy(); };

  let wire: Wire; let pipeline = 1; let loginDelay = 0; let count: number;
  try {
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => socket.destroy(new Error('timeout')), 20_000);
      const done = (fn: () => void) => () => { clearTimeout(t); fn(); };
      socket.once('secureConnect', done(resolve)).on('error', (e) => done(() => reject(connectError(e)))()).once('close', done(() => reject(connectError(null))));
    });
    wire = new Wire(socket);
    const capabilities = async () => {
      if (!(await wire.ask('CAPA')).ok) return;
      for (const l of await wire.lines(100)) {
        const [name = '', value = ''] = l.toUpperCase().split(' ');
        // "EXPIRE 0": may delete a message as soon as it has been fetched.
        if (name === 'EXPIRE' && value === '0') throw new SyncError('service', 'pop_deletes_mail');
        if (name === 'PIPELINING') pipeline = PIPELINE;
        if (name === 'LOGIN-DELAY') loginDelay = Math.min(3600, Math.max(loginDelay, Number(value) || 0));
      }
    };
    count = await wire.within(async () => {
      if (!(await wire.answer()).ok) throw new SyncError('service', 'mailbox_busy');
      await capabilities();
      for (const c of [`USER ${secret.username}`, `PASS ${secret.password}`]) {
        const a = await wire.ask(c);
        if (!a.ok) throw loginError(a.text);
      }
      await capabilities(); // some servers only say everything after login
      const stat = await wire.ask('STAT');
      const n = Number(/^(\d+)/.exec(stat.text)?.[1] ?? NaN);
      if (!stat.ok || !Number.isSafeInteger(n)) throw unsupported();
      if (n > MAX_MESSAGES) throw new SyncError('service', 'mailbox_too_large');
      return n;
    });
  } catch (e) {
    end();
    throw e instanceof SyncError ? e : lost();
  }

  /** Any failure leaves the conversation in an unknown state, so the connection ends with it. */
  const guard = async <T>(fn: () => Promise<T>): Promise<T> => {
    try { return await fn(); } catch (e) { end(); throw e instanceof SyncError ? e : lost(); }
  };

  /** One line per message. Fewer than the server counted means it is hiding some, and those must not look deleted. */
  async function listing(command: string): Promise<string[]> {
    if (!(await wire.ask(command)).ok) throw unsupported();
    const out = new Array<string>(count); let got = 0;
    for (const l of await wire.lines(count)) {
      const [, at, value] = /^(\d+)\s+(\S+)/.exec(l) ?? [];
      const i = Number(at) - 1;
      if (!value || !(i >= 0 && i < count) || out[i] !== undefined) throw new SyncError('service', 'incomplete_answer');
      out[i] = value; got++;
    }
    if (got !== count) throw new SyncError('service', 'incomplete_answer');
    return out;
  }

  interface Entry { n: number; at: number; size: number; id: string }
  let entries: Entry[] = []; // in the order of our own numbers
  let byNumber = new Map<number, Entry>();
  let epoch = 0; let next = 1; let since: Date | null = null; let sinceUpTo = 0; let ready = false;

  async function* infos(wanted: Entry[]): AsyncGenerator<MessageInfo> {
    for (let i = 0; i < wanted.length; i += pipeline) {
      const part = wanted.slice(i, i + pipeline);
      const heads = await wire.within(async () => {
        wire.send(...part.map((e) => `TOP ${e.at} 0`));
        const out: (string | null)[] = [];
        for (let k = 0; k < part.length; k++) {
          if (!(await wire.answer()).ok) { out.push(null); continue; }
          const kept: Buffer[] = []; let size = 0;
          for await (const c of wire.message()) {
            if (size < KEEP_HEADER) kept.push(c.subarray(0, KEEP_HEADER - size));
            if ((size += c.length) > MAX_HEADER) throw unsupported();
          }
          out.push(Buffer.concat(kept).toString('latin1'));
        }
        return out;
      });
      for (const [k, e] of part.entries()) {
        const head = heads[k]; // null: a damaged message. Fetching it will fail too, and is then given up like any other.
        const received = head == null ? NO_DATE : receivedAt(head);
        const messageId = head == null ? '' : header(head, 'message-id');
        yield { uid: e.n, size: e.size, seen: false, receivedAt: received, messageId: messageId || received !== NO_DATE ? messageId : `uidl:${e.id}` };
      }
    }
  }

  return {
    get uidValidity() { return epoch; },
    canPush: false,
    loginDelay,
    isOld: (i) => since !== null && i.uid <= sinceUpTo && i.receivedAt < since,
    prepare: (number) => ready ? Promise.resolve() : guard(async () => {
      const [ids, sizes] = await wire.within(async () => count ? [await listing('UIDL'), await listing('LIST')] : [[], []]);
      // Without headers there are no dates, and old mail can't be told from new. One damaged message is no proof.
      const probes = [...new Set([1, Math.ceil(count / 2), count])].filter((at) => at > 0); let works = !count;
      for (const at of probes) if (!works && (await wire.within(() => wire.ask(`TOP ${at} 0`))).ok) { for await (const _ of wire.message()); works = true; }
      if (!works) throw unsupported();
      // Some servers give identical copies the same ID, so the second one is told apart by being second.
      const seen = new Map<string, number>();
      const unique = ids.map((id) => { const k = seen.get(id) ?? 0; seen.set(id, k + 1); return k ? `${id} ${k}` : id; });
      const r = await number(unique);
      ({ epoch, next, since, sinceUpTo } = r);
      entries = unique.map((id, i) => ({ id, at: i + 1, n: r.numbers[i]!, size: Number(sizes[i]) || 0 })).sort((a, b) => a.n - b.n);
      byNumber = new Map(entries.map((e) => [e.n, e]));
      ready = true;
    }),
    uidNext: async () => next,
    list: (from, to) => guard(async () => {
      const out: MessageInfo[] = [];
      for await (const i of infos(entries.filter((e) => e.n >= from && e.n <= to))) out.push(i);
      return out;
    }),
    /**
     * Asking for the date of every message can take very long. If a sample shows
     * they are in order, look only where it matters, with a margin. isOld() still
     * checks each message from there on.
     */
    firstSince: (day) => guard(async () => {
      const step = Math.ceil(entries.length / 40);
      if (step < 10) return entries[0]?.n ?? null;
      const sample = entries.filter((_, i) => i % step === 0); const dates: number[] = [];
      for await (const i of infos(sample)) dates.push(i.receivedAt.getTime());
      if (dates.some((d, i) => i > 0 && d < dates[i - 1]! - 86_400_000)) return entries[0]!.n;
      const first = dates.findIndex((d) => d >= day.getTime() - 86_400_000);
      return entries[Math.max(0, ((first < 0 ? dates.length : first) - 2) * step)]!.n;
    }),
    download: (n) => guard(async () => {
      const e = byNumber.get(n);
      if (!e) return null; // the list was complete, so it is gone
      if (!(await wire.within(() => wire.ask(`RETR ${e.at}`))).ok) throw new SyncError('service', 'incomplete_answer');
      return Readable.from((async function* () {
        let whole = false;
        try { yield* wire.message(); whole = true; } finally { if (!whole) end(); }
      })(), { objectMode: false });
    }),
    waitForMail: async () => {},
    async close() {
      if (!socket.destroyed) await wire.within(() => wire.ask('QUIT')).catch(() => {});
      end();
    },
  };
}
