/** Hands messages to the courier, the only program that can use Gmail app passwords. */
import { SyncError, type ErrorKind } from './errors.ts';
import type { Gmail } from './gmail.ts';

/** Here `access` is not a secret but the address locked in with the mailbox password. The courier delivers to no other. */
export interface Courier extends Pick<Gmail, 'deliver' | 'ensureLabel' | 'labelsByName' | 'timeoutMs'> {
  ready(userId: string, address: string, signal: AbortSignal): Promise<void>;
}
const KINDS = new Set<ErrorKind>(['revoked', 'message', 'service']);

export function createCourierClient(o: { url: string; token: string; fetch?: typeof fetch }): Courier {
  const http = o.fetch ?? fetch; const text = (s: string) => Buffer.from(s).toString('base64url');
  const unreachable = () => new SyncError('service', 'courier_unreachable');
  async function ask(path: string, userId: string, address: string, init: RequestInit): Promise<void> {
    const res = await http(`${o.url}${path}`, { method: 'POST', redirect: 'error', ...init, headers: { authorization: `Bearer ${o.token}`, 'x-user': userId, 'x-address': text(address), ...init.headers } });
    const e = await res.json().catch(() => ({})) as { kind?: ErrorKind; code?: string };
    if (res.ok) return;
    if (res.status === 422 && e.kind && KINDS.has(e.kind) && /^[a-z_]{1,40}$/.test(e.code ?? '')) throw new SyncError(e.kind, e.code!);
    throw unreachable();
  }
  return {
    labelsByName: true,
    // Gmail takes 1.3 seconds per MB this way, twice with a label: 90 seconds for the largest message, and one may be waiting ahead of it.
    timeoutMs: 240_000,
    ensureLabel: async (_userId, _address, name) => name,
    ready: (userId, address, signal) => ask('/ready', userId, address, { signal }).catch((e) => { throw e instanceof SyncError ? e : unreachable(); }),
    async deliver(userId, address, message, signal) {
      const label = message.labelIds.find((l) => l !== 'INBOX' && l !== 'UNREAD');
      let sourceError: unknown;
      // Ends the request without completing it if the source fails, so the courier throws away what it has.
      async function* body() { try { for await (const chunk of message.content) yield chunk as Buffer; } catch (e) { sourceError = e; throw e; } }
      try {
        await ask('/add', userId, address, { signal, duplex: 'half', body: body() as unknown as BodyInit,
          headers: { 'content-type': 'message/rfc822', ...(label ? { 'x-label': text(label) } : {}), ...(message.labelIds.includes('UNREAD') ? {} : { 'x-seen': '1' }) } } as RequestInit);
      } catch (e) {
        if (sourceError) throw new SyncError('message', 'source_read_failed');
        throw e instanceof SyncError ? e : unreachable();
      }
    },
  };
}
