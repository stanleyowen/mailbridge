/**
 * The only file that talks to Gmail with an app password. Such a password opens
 * the whole account, so there is deliberately no way here to read, search or
 * delete: a box can take a message, and that is all.
 */
import type { ConnectionOptions } from 'node:tls';
import { ImapFlow } from 'imapflow';
import { resolvePublic } from '@mailbridge/core/net-guard';
import type { GmailAppSecret } from '@mailbridge/core/validate';

/** Fixed, never taken from data: nothing can make us send an app password anywhere else. */
const HOST = 'imap.gmail.com';

export type Kind = 'revoked' | 'message' | 'service';
/** Short fixed codes only. A server's own words can contain personal data. */
export class CourierError extends Error {
  readonly kind: Kind; readonly code: string;
  constructor(kind: Kind, code: string) { super(code); this.kind = kind; this.code = code; }
}
export const refused = () => new CourierError('revoked', 'gmail_password_refused');
const unreachable = () => new CourierError('service', 'gmail_unreachable');

export interface Letter { raw: Buffer; seen: boolean; label?: string; date?: Date }
export interface Box { usable(): boolean; add(l: Letter): Promise<void>; close(): Promise<void> }
export type OpenBox = (s: GmailAppSecret) => Promise<Box>;
/** Tests only: a local server with its own certificate. */
export interface BoxOptions { testOverride?: { address: string; port: number; tls: ConnectionOptions } }

export function createBoxOpener({ testOverride: local }: BoxOptions = {}): OpenBox {
  return async (secret) => {
    const address = local?.address ?? (await resolvePublic(HOST).catch(() => { throw unreachable(); })).address;
    const client = new ImapFlow({
      host: address, servername: HOST, port: local?.port ?? 993, secure: true, auth: { user: secret.address, pass: secret.password },
      tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true, ...local?.tls },
      logger: false, disableAutoIdle: true, disableCompression: true, maxLiteralSize: 2 ** 20, maxResponseSize: 2 ** 20,
      connectionTimeout: 20_000, greetingTimeout: 15_000, socketTimeout: 90_000,
    });
    client.on('error', () => {}); // the failing call reports it
    try { await client.connect(); } catch (e) {
      client.close();
      const { authenticationFailed, serverResponseCode } = e as { authenticationFailed?: boolean; serverResponseCode?: string };
      // Google also says no when it is busy. Only a clear refusal may count, or people would have to make a new one for nothing.
      throw authenticationFailed && (serverResponseCode === 'AUTHENTICATIONFAILED' || serverResponseCode === 'ALERT') ? refused() : unreachable();
    }

    const append = async (path: string, l: Letter) => {
      try {
        if (await client.append(path, l.raw, l.seen ? ['\\Seen'] : [], l.date)) return;
      } catch (e) {
        const { serverResponseCode: code, responseStatus: status } = e as { serverResponseCode?: string; responseStatus?: string };
        if (code === 'TRYCREATE') throw e;
        if (code === 'APPENDLIMIT' || code === 'TOOBIG') throw new CourierError('message', 'message_too_large');
        if (code === 'OVERQUOTA' || code === 'THROTTLED' || code === 'LIMIT' || code === 'UNAVAILABLE') throw new CourierError('service', 'gmail_busy');
        if (client.usable && (status === 'NO' || status === 'BAD')) throw new CourierError('message', 'gmail_refused_message');
      }
      throw unreachable();
    };
    return {
      usable: () => client.usable,
      async add(l) {
        // The label first: if we are interrupted, the message is missing from the inbox and gets sent again.
        if (l.label) {
          const label = l.label;
          await append(label, l).catch(async (e) => {
            if (e instanceof CourierError) throw e;
            await client.mailboxCreate(label).catch(() => { throw new CourierError('service', client.usable ? 'gmail_label_refused' : 'gmail_unreachable'); });
            await append(label, l);
          }).catch((e) => { throw e instanceof CourierError ? e : new CourierError('service', 'gmail_label_refused'); });
        }
        await append('INBOX', l).catch((e) => { throw e instanceof CourierError ? e : unreachable(); });
      },
      async close() {
        const t = setTimeout(() => client.close(), 3000);
        await client.logout().catch(() => client.close());
        clearTimeout(t);
      },
    };
  };
}
