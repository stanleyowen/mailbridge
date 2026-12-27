import type { ConnectionOptions } from 'node:tls';
import { Readable } from 'node:stream';
import { ImapFlow } from 'imapflow';
import { NetGuardError, resolvePublic, type Lookup } from '@mailbridge/core/net-guard';
import type { MailboxSecret } from '@mailbridge/core/validate';
import { SyncError } from './errors.ts';

export interface MessageInfo { uid: number; size: number; receivedAt: Date; messageId: string; seen: boolean }

/** Read-only view of one inbox. There is deliberately no way to change anything. */
export interface Source {
  readonly uidValidity: number;
  readonly canPush: boolean;
  /** Next number the server will use, as far as we know. */
  uidNext(): Promise<number>;
  list(from: number, to: number): Promise<MessageInfo[]>;
  /** Lowest number of a message received on or after this day, or null. */
  firstSince(since: Date): Promise<number | null>;
  /** null if the message no longer exists. */
  download(uid: number): Promise<Readable | null>;
  /** Resolves when new mail may have arrived, the connection drops, or time is up. */
  waitForMail(ms: number, signal: AbortSignal): Promise<void>;
  close(): Promise<void>;
}
export type OpenSource = (secret: MailboxSecret, signal: AbortSignal) => Promise<Source>;

export interface SourceOptions {
  lookup?: Lookup;
  /** Tests only: a local server with its own certificate and port. */
  testOverride?: { address: string; port: number; tls: ConnectionOptions };
}

/**
 * Anyone can point us at a server they control, so its answers are untrusted.
 * Messages arrive in 64 KB pieces; nothing we ask for comes near these sizes.
 * The library's own limits are 1 and 2 GB. No compression: a small answer
 * could unpack into a huge one.
 */
const LIMITS = { maxLiteralSize: 2 ** 20, maxResponseSize: 4 * 2 ** 20, maxResponseTokens: 100_000, disableCompression: true };

export function createSourceOpener(o: SourceOptions = {}): OpenSource {
  return async (secret, signal) => {
    let target: { host: string; address: string };
    try {
      target = o.testOverride ? { host: secret.host, address: o.testOverride.address } : await resolvePublic(secret.host, o.lookup);
    } catch (e) {
      throw new SyncError('service', e instanceof NetGuardError ? 'server_not_allowed' : 'server_not_found');
    }
    const client = new ImapFlow({
      host: target.address, servername: target.host, port: o.testOverride?.port ?? secret.port, secure: true,
      auth: { user: secret.username, pass: secret.password },
      tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true, ...o.testOverride?.tls },
      ...LIMITS, logger: false, disableAutoIdle: true, connectionTimeout: 20_000, greetingTimeout: 15_000, socketTimeout: 120_000,
    });
    client.on('error', () => {}); // the failing call reports it
    const abort = () => client.close();
    signal.addEventListener('abort', abort, { once: true });
    const guard = async <T>(fn: () => Promise<T>): Promise<T> => {
      try {
        const out = await fn();
        // After a disconnect ImapFlow can answer "nothing" instead of failing.
        // Believing that would mean dropping mail that is still there.
        if (!client.usable || !client.mailbox) throw new SyncError('service', 'connection_lost');
        return out;
      } catch (e) {
        if (e instanceof SyncError) throw e;
        throw new SyncError('service', 'connection_lost');
      }
    };
    let uidValidity: number;
    try {
      if (signal.aborted) throw new SyncError('service', 'stopped');
      await client.connect();
      const box = await client.mailboxOpen('INBOX', { readOnly: true });
      uidValidity = Number(box.uidValidity);
      if (!Number.isSafeInteger(uidValidity) || uidValidity <= 0) throw new SyncError('service', 'server_not_supported');
    } catch (e) {
      signal.removeEventListener('abort', abort);
      client.close();
      if (e instanceof SyncError) throw e;
      if ((e as { authenticationFailed?: boolean }).authenticationFailed) throw new SyncError('login', 'login_refused');
      const code = String((e as { code?: unknown }).code ?? '');
      throw new SyncError('service', /CERT|SELF_SIGNED|ALTNAME|UNABLE_TO/.test(code) ? 'bad_certificate' : 'cannot_connect');
    }

    /** Passes the message on, but fails at the end if any of it is missing. */
    async function* complete(uid: number, content: Readable, expected: number): AsyncGenerator<Buffer> {
      let bytes = 0;
      try {
        for await (const chunk of content) { bytes += (chunk as Buffer).length; yield chunk as Buffer; }
        if (!client.usable) throw new SyncError('service', 'connection_lost');
        if (bytes < expected) {
          // Some servers state a wrong size, so ask whether there really is more.
          const rest = await client.fetchOne(String(uid), { uid: true, source: { start: bytes, maxLength: 1 } }, { uid: true });
          if (!rest || rest.source?.length) throw new SyncError('service', 'incomplete_answer');
        }
      } finally {
        content.destroy();
      }
    }

    return {
      uidValidity,
      canPush: client.capabilities.has('IDLE'),
      uidNext: () => guard(async () => {
        const s = await client.status('INBOX', { uidNext: true });
        if (s && s.uidNext) return Number(s.uidNext);
        const last = await client.fetchOne('*', { uid: true });
        return last ? last.uid + 1 : 1;
      }),
      list: (from, to) => guard(async () => {
        const range = `${from}:${to}`;
        const expected = await client.search({ uid: range }, { uid: true });
        if (!expected) throw new SyncError('service', 'search_failed');
        const out: MessageInfo[] = [];
        if (expected.length === 0) return out;
        for await (const m of client.fetch(range, { uid: true, size: true, internalDate: true, flags: true, headers: ['message-id'] }, { uid: true })) {
          if (m.uid < from || m.uid > to) continue; // some servers answer with the newest message
          out.push({
            uid: m.uid, size: m.size ?? 0, receivedAt: new Date(m.internalDate ?? 0), seen: m.flags?.has('\\Seen') ?? false,
            messageId: /^message-id:\s*(.+)$/im.exec((m.headers?.toString('latin1') ?? '').replace(/\r?\n[ \t]+/g, ' '))?.[1]?.trim() ?? '',
          });
        }
        // Never move past a message the server failed to show us.
        const got = new Set(out.map((m) => m.uid));
        if (expected.some((u) => u >= from && u <= to && !got.has(u))) throw new SyncError('service', 'incomplete_answer');
        return out.sort((a, b) => a.uid - b.uid);
      }),
      firstSince: (since) => guard(async () => {
        const uids = await client.search({ since }, { uid: true });
        if (!uids) throw new SyncError('service', 'search_failed');
        return uids.length ? uids.reduce((a, b) => Math.min(a, b)) : null;
      }),
      download: (uid) => guard(async () => {
        const d = await client.download(String(uid), undefined, { uid: true }) as { content?: Readable; meta?: { expectedSize?: number } };
        if (d.content) return Readable.from(complete(uid, d.content, d.meta?.expectedSize ?? 0), { objectMode: false });
        const still = await client.search({ uid: String(uid) }, { uid: true });
        if (!still || still.includes(uid)) throw new SyncError('service', 'incomplete_answer');
        return null; // the server confirms it is gone
      }),
      waitForMail: (ms, s) => new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer); s.removeEventListener('abort', done);
          client.off('exists', done); client.off('close', done); resolve();
        };
        const timer = setTimeout(done, ms);
        if (s.aborted || !client.usable) return done();
        s.addEventListener('abort', done, { once: true });
        client.on('exists', done); client.on('close', done);
        client.idle().catch(() => done());
      }),
      async close() {
        signal.removeEventListener('abort', abort);
        const t = setTimeout(() => client.close(), 3000);
        await client.logout().catch(() => client.close());
        clearTimeout(t);
      },
    };
  };
}
