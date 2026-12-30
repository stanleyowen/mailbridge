/**
 * Takes messages from the worker and adds them to Gmail with an app password.
 * It answers two questions and no others: "may I deliver to this address?" and
 * "please add this message". A hacked worker could add junk, but not read mail.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import { openSealed, type KeyUnwrapper } from '@mailbridge/core/seal';
import { parseGmailAppSecret, parseLabel, type GmailAppSecret } from '@mailbridge/core/validate';
import { CourierError, refused, type Box, type Letter, type OpenBox } from './box.ts';
import type { CourierStore, Credential } from './store.ts';

export interface CourierOptions {
  store: CourierStore; unwrapper: KeyUnwrapper; open: OpenBox;
  /** Shared with the worker only. */
  token: string;
  log?: (event: string, fields?: Record<string, string | number>) => void;
  /** Bytes: one message (what Gmail announces as its limit), all messages in memory together, and one person's day. Google stops at 500 MB a day. */
  maxMessage?: number; maxHeld?: number; maxDay?: number;
  idleMs?: number; tryMs?: number; retryLoginMs?: number;
}
interface Session { sealed: string; box: Box | null; busy: number; used: number; turn: Promise<unknown>; refusals: number; notBefore: number }

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const hash = (s: string) => createHash('sha256').update(s).digest();
const mismatch = () => new CourierError('service', 'gmail_account_mismatch');
const busy = () => new CourierError('service', 'gmail_busy');

/** When the message says it was sent, so Gmail sorts it there. Nothing if it makes no sense. */
export function sentAt(raw: Buffer, now = Date.now()): Date | undefined {
  const end = raw.indexOf('\r\n\r\n'); const head = raw.toString('latin1', 0, Math.min(end < 0 ? raw.length : end, 65_536));
  const at = Date.parse(/^date:[ \t]*([^\r\n]{1,100})/im.exec(head)?.[1]?.replace(/\([^)]*\)/g, '').trim() ?? '');
  return at > 0 && at < now + 86_400_000 ? new Date(at) : undefined;
}

export function createCourier(o: CourierOptions) {
  const { store, log = () => {}, maxMessage = 34 * 2 ** 20, maxHeld = 128 * 2 ** 20, maxDay = 450 * 2 ** 20, idleMs = 60_000, tryMs = 1_500, retryLoginMs = 60_000 } = o;
  const sessions = new Map<string, Session>();
  const days = new Map<string, number>(); let today = '';
  if (o.token.length < 32) throw new Error('the token is too short');
  const token = hash(`Bearer ${o.token}`);
  let held = 0; let stopping = false;

  /** The app password, if it belongs to this person and this address. The worker got the address out of the mailbox's own locked secret. */
  async function unlock(c: Credential, address?: string): Promise<GmailAppSecret> {
    let s: GmailAppSecret;
    try { s = parseGmailAppSecret(await openSealed(o.unwrapper, { purpose: 'gmail-app-password', userId: c.user_id }, c.sealed)); } catch { throw mismatch(); }
    if (address !== undefined && s.address.toLowerCase() !== address.toLowerCase()) throw mismatch();
    return s;
  }
  async function allowed(userId: string, address: string): Promise<{ c: Credential; secret: GmailAppSecret }> {
    const c = await store.credential(userId); // asked every time, so disconnecting counts at once
    if (!c) throw new CourierError('service', 'no_credentials');
    const secret = await unlock(c, address);
    if (c.error) throw refused();
    return { c, secret };
  }

  const session = (userId: string): Session => {
    let s = sessions.get(userId);
    if (!s) sessions.set(userId, s = { sealed: '', box: null, busy: 0, used: 0, turn: Promise.resolve(), refusals: 0, notBefore: 0 });
    return s;
  };
  async function connected(s: Session, c: Credential, secret: GmailAppSecret): Promise<Box> {
    if (s.sealed !== c.sealed) { await s.box?.close(); Object.assign(s, { box: null, sealed: c.sealed, refusals: 0, notBefore: 0 }); }
    if (s.box?.usable()) return s.box;
    if (Date.now() < s.notBefore) throw busy();
    try { s.box = await o.open(secret); s.refusals = 0; return s.box; } catch (e) {
      s.box = null;
      const err = e instanceof CourierError ? e : new CourierError('service', 'unexpected');
      if (err.kind !== 'revoked') throw err;
      // One that worked before gets the benefit of the doubt: Google sometimes refuses for a moment.
      if (++s.refusals >= 3 || !c.checked) { await store.result(c, err.code); log('password_refused'); throw err; }
      s.notBefore = Date.now() + retryLoginMs;
      throw busy();
    }
  }

  /** One message at a time per person, over one connection. */
  async function add(userId: string, address: string, letter: Letter, gone: () => boolean): Promise<void> {
    const s = session(userId); s.busy++;
    const mine = s.turn.then(async () => {
      if (gone()) return; // the worker gave up waiting and will send it again
      const { c, secret } = await allowed(userId, address);
      const day = new Date().toISOString().slice(0, 10); if (day !== today) { today = day; days.clear(); }
      const size = letter.raw.length * (letter.label ? 2 : 1); const sent = days.get(userId) ?? 0;
      if (sent > 0 && sent + size > maxDay) throw busy();
      const box = await connected(s, c, secret);
      days.set(userId, sent + size);
      await box.add(letter);
      if (!c.checked) await store.result(c, null);
    });
    s.turn = mine.catch(() => {});
    try { await mine; } finally { s.busy--; s.used = Date.now(); }
  }

  /** The whole message, or an error. A cut-off one must never look complete. */
  async function receive(req: IncomingMessage): Promise<{ raw: Buffer; done: () => void }> {
    const parts: Buffer[] = []; let size = 0; let no: CourierError | undefined;
    const done = () => { held -= size; size = 0; parts.length = 0; };
    try {
      for await (const part of req as AsyncIterable<Buffer>) {
        if (no) continue; // read to the end anyway: a worker that is still sending wouldn't hear the answer
        size += part.length; held += part.length; parts.push(part);
        if (size > maxMessage) no = new CourierError('message', 'message_too_large');
        else if (held > maxHeld) no = busy();
        if (no) done();
      }
      if (no) throw no;
      if (!req.complete || !size) throw new CourierError('message', 'source_read_failed');
      const raw = Buffer.concat(parts); parts.length = 0; // not in memory twice
      return { raw, done };
    } catch (e) { done(); throw e instanceof CourierError ? e : new CourierError('message', 'source_read_failed'); }
  }

  const server = createServer({ maxHeaderSize: 8192, headersTimeout: 10_000, /* longer than the worker waits, so that one decides */ requestTimeout: 300_000 }, (req, res) => {
    const text = (name: string) => { const v = req.headers[name]; return typeof v === 'string' ? Buffer.from(v, 'base64url').toString() : undefined; };
    const answer = (status: number, body: object) => { if (!res.headersSent && !res.destroyed) res.writeHead(status, { 'content-type': 'application/json', ...(req.complete ? {} : { connection: 'close' }) }).end(JSON.stringify(body)); };
    void (async () => {
      if (!timingSafeEqual(hash(String(req.headers.authorization ?? '')), token)) return answer(401, {});
      const userId = String(req.headers['x-user'] ?? ''); const address = text('x-address');
      if (req.method !== 'POST' || !UUID.test(userId) || !address) return answer(400, {});
      if (req.url === '/ready') { await allowed(userId, address); return answer(200, {}); }
      if (req.url !== '/add') return answer(404, {});
      const label = parseLabel(text('x-label'));
      const { raw, done } = await receive(req);
      try {
        const date = sentAt(raw);
        await add(userId, address, { raw, seen: req.headers['x-seen'] === '1', ...(label ? { label } : {}), ...(date ? { date } : {}) }, () => res.destroyed);
      } finally { done(); }
      answer(200, {});
    })().catch((e) => {
      const err = e instanceof CourierError ? e : new CourierError('service', 'unexpected');
      if (!(e instanceof CourierError)) log('request_failed', { kind: (e as Error)?.name ?? '' }); // never the message: it can contain data
      answer(422, { kind: err.kind, code: err.code });
    });
  });
  server.maxConnections = 500;

  /** New app passwords are tried at once, so people see right away whether they work. */
  const later = new Map<string, number>();
  async function tryNew() {
    for (const [k, until] of later) if (until < Date.now()) later.delete(k);
    await Promise.all((await store.untried()).filter((c) => !later.has(c.sealed)).map(async (c) => {
      try {
        const box = await o.open(await unlock(c)); await store.result(c, null); await box.close(); log('password_works');
      } catch (e) {
        if (e instanceof CourierError && (e.kind === 'revoked' || e.code === 'gmail_account_mismatch')) { await store.result(c, refused().code); log('password_refused'); }
        else later.set(c.sealed, Date.now() + 15_000);
      }
    }));
  }
  async function closeIdle() {
    for (const [id, s] of sessions) {
      if (s.busy || Date.now() - s.used < idleMs || Date.now() < s.notBefore) continue;
      if (!s.refusals) sessions.delete(id);
      const box = s.box; s.box = null; await box?.close();
    }
  }
  const timers = new Map<string, NodeJS.Timeout>(); let alive = 0;
  const every = (name: string, ms: number, fn: () => Promise<void>) => {
    void fn().then(() => { alive = Date.now(); }, () => log('loop_error', { loop: name })).then(() => { if (!stopping) timers.set(name, setTimeout(() => every(name, ms, fn), ms)); });
  };

  return {
    alive: () => Date.now() - alive < 60_000,
    async start(port: number, host: string): Promise<number> {
      await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, host, resolve); });
      every('try', tryMs, tryNew); every('idle', Math.min(idleMs, 15_000), closeIdle);
      return (server.address() as { port: number }).port;
    },
    /** Finishes the messages it has. */
    async stop() {
      stopping = true; for (const t of timers.values()) clearTimeout(t);
      const closed = new Promise<void>((r) => server.close(() => r())); server.closeIdleConnections();
      const hard = setTimeout(() => server.closeAllConnections(), 20_000);
      await closed; clearTimeout(hard);
      await Promise.all([...sessions.values()].map((s) => s.turn.then(() => s.box?.close())));
    },
  };
}
