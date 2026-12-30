import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { SyncError } from './errors.ts';

export interface OutgoingMessage { content: Readable; labelIds: string[] }
export interface Gmail {
  /** Labels go by name, so there is no id to look up or remember. */
  labelsByName?: true;
  /** If one message may take longer than usual. */
  timeoutMs?: number;
  deliver(userId: string, refreshToken: string, message: OutgoingMessage, signal: AbortSignal): Promise<void>;
  /** The id of the label with this name, creating it if needed. */
  ensureLabel(userId: string, refreshToken: string, name: string, signal: AbortSignal): Promise<string>;
  /** Google's ID of the account this permission belongs to. */
  owner(userId: string, refreshToken: string, signal: AbortSignal): Promise<string>;
  /** Hands the permission back to Google. */
  revoke(refreshToken: string): Promise<void>;
}

export interface GmailOptions {
  clientId: string; clientSecret: string;
  apiUrl?: string; tokenUrl?: string; revokeUrl?: string; userInfoUrl?: string; fetch?: typeof fetch;
}

const RATE_REASONS = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'dailyLimitExceeded', 'quotaExceeded', 'backendError']);

export function createGmail(o: GmailOptions): Gmail {
  const http = o.fetch ?? fetch;
  const api = o.apiUrl ?? 'https://gmail.googleapis.com';
  const tokenUrl = o.tokenUrl ?? 'https://oauth2.googleapis.com/token';
  const revokeUrl = o.revokeUrl ?? 'https://oauth2.googleapis.com/revoke';
  const tokens = new Map<string, { value: string; until: number; refreshToken: string }>();

  async function accessToken(userId: string, refreshToken: string, signal: AbortSignal): Promise<string> {
    const hit = tokens.get(userId);
    if (hit && hit.until > Date.now() && hit.refreshToken === refreshToken) return hit.value;
    const body = new URLSearchParams({ client_id: o.clientId, client_secret: o.clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' });
    const res = await http(tokenUrl, { method: 'POST', body, signal, redirect: 'error' }).catch(() => { throw new SyncError('service', 'google_unreachable'); });
    const data = await res.json().catch(() => ({})) as { access_token?: string; expires_in?: number; error?: string };
    if (data.error === 'invalid_grant') throw new SyncError('revoked', 'gmail_access_revoked');
    if (!res.ok || !data.access_token) throw new SyncError('service', 'google_token_error');
    for (const [k, v] of tokens) if (v.until <= Date.now()) tokens.delete(k);
    tokens.set(userId, { value: data.access_token, until: Date.now() + ((data.expires_in ?? 3600) - 120) * 1000, refreshToken });
    return data.access_token;
  }

  async function refusal(userId: string, res: Response): Promise<SyncError> {
    const err = await res.json().catch(() => ({})) as { error?: { message?: string; errors?: { reason?: string }[] } };
    const reason = err.error?.errors?.[0]?.reason ?? '';
    if (res.status === 401) { tokens.delete(userId); return new SyncError('service', 'gmail_token_rejected'); }
    if (res.status === 429 || res.status >= 500 || RATE_REASONS.has(reason)) return new SyncError('service', 'gmail_busy');
    if (res.status === 403) return new SyncError('revoked', 'gmail_permission_missing');
    if (reason === 'failedPrecondition') return new SyncError('service', 'gmail_not_available');
    // The user deleted the label in Gmail. Not the message's fault: make the label again, then retry.
    if (res.status === 400 && err.error?.message?.startsWith('Invalid label:')) return new SyncError('service', 'gmail_label_missing');
    return new SyncError('message', res.status === 413 ? 'message_too_large' : 'gmail_refused_message');
  }

  return {
    async owner(userId, refreshToken, signal) {
      const token = await accessToken(userId, refreshToken, signal);
      const res = await http(o.userInfoUrl ?? 'https://openidconnect.googleapis.com/v1/userinfo', { signal, redirect: 'error', headers: { authorization: `Bearer ${token}` } })
        .catch(() => { throw new SyncError('service', 'google_unreachable'); });
      if (res.status === 401) tokens.delete(userId);
      const { sub } = await res.json().catch(() => ({})) as { sub?: unknown };
      if (!res.ok || typeof sub !== 'string' || !sub) throw new SyncError('service', 'google_account_unknown');
      return sub;
    },

    async ensureLabel(userId, refreshToken, name, signal) {
      const token = await accessToken(userId, refreshToken, signal);
      const call = (body?: string) => http(`${api}/gmail/v1/users/me/labels`, {
        method: body ? 'POST' : 'GET', signal, redirect: 'error', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body } : {}),
      }).catch(() => { throw new SyncError('service', 'gmail_unreachable'); });
      const find = async () => {
        const res = await call();
        if (!res.ok) throw await refusal(userId, res);
        const { labels = [] } = await res.json() as { labels?: { id: string; name: string; type?: string }[] };
        return labels.find((l) => l.type !== 'system' && l.name.toLowerCase() === name.toLowerCase())?.id;
      };
      const existing = await find();
      if (existing) return existing;
      const res = await call(JSON.stringify({ name }));
      if (res.ok) return (await res.json() as { id: string }).id;
      const raced = res.status === 409 ? await find() : undefined;
      if (raced) return raced;
      const e = res.status === 409 ? undefined : await refusal(userId, res);
      throw e && e.kind !== 'message' ? e : new SyncError('service', 'gmail_label_refused');
    },

    async revoke(refreshToken) {
      const res = await http(revokeUrl, { method: 'POST', body: new URLSearchParams({ token: refreshToken }), redirect: 'error', signal: AbortSignal.timeout(20_000) })
        .catch(() => { throw new SyncError('service', 'google_unreachable'); });
      await res.body?.cancel();
      if (!res.ok && res.status !== 400) throw new SyncError('service', 'google_revoke_failed'); // 400: already gone
    },

    async deliver(userId, refreshToken, message, signal) {
      const token = await accessToken(userId, refreshToken, signal);
      const boundary = `mb-${randomUUID()}`;
      let sourceError: unknown;
      async function* body() {
        yield Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ labelIds: message.labelIds })}\r\n--${boundary}\r\nContent-Type: message/rfc822\r\n\r\n`);
        try {
          for await (const chunk of message.content) yield chunk as Buffer;
        } catch (e) { sourceError = e; throw e; }
        yield Buffer.from(`\r\n--${boundary}--\r\n`);
      }
      let res: Response;
      try {
        res = await http(`${api}/upload/gmail/v1/users/me/messages/import?uploadType=multipart&internalDateSource=dateHeader`, {
          method: 'POST', signal, redirect: 'error', duplex: 'half', body: body() as unknown as BodyInit,
          headers: { authorization: `Bearer ${token}`, 'content-type': `multipart/related; boundary=${boundary}` },
        } as RequestInit);
      } catch {
        // A message its own server can't deliver must not block the mailbox forever.
        throw sourceError ? new SyncError('message', 'source_read_failed') : new SyncError('service', 'gmail_unreachable');
      }
      if (res.ok) { await res.body?.cancel(); return; }
      throw await refusal(userId, res);
    },
  };
}
