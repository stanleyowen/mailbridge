import { importSealingKey, seal } from '@mailbridge/core/seal';

export const API: string = import.meta.env.VITE_API_URL || 'http://localhost:8787';
const PIN: string | undefined = import.meta.env.VITE_KEY_PIN;

export interface Box {
  id: string; name: string; label: string | null; state: 'active' | 'paused' | 'needs_password'; error: string | null;
  checkedAt: string | null; delivered: number; failed: number; createdAt: string;
}
export interface Me { id: string; googleId: string; email: string; gmail: 'none' | 'waitlist' | 'connected' | 'revoked'; sealing: { keyId: string; publicKey: string }; mailboxes: Box[] }

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, code: string) { super(code); this.status = status; }
}

export async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(API + path, { method, credentials: 'include', ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  } catch { throw new ApiError(0, 'offline'); }
  const data = await res.json().catch(() => ({})) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'unknown');
  return data as T;
}

/**
 * Locks the password before it leaves the browser. The key comes from the api,
 * so it is checked against the one built into this page: whoever controls only
 * the api can't swap in their own.
 */
export async function lock(me: Me, secret: { host: string; username: string; password: string }): Promise<string> {
  if (PIN) {
    const der = Uint8Array.from(atob(me.sealing.publicKey.replace(/-----[^-]+-----|\s/g, '')), (c) => c.charCodeAt(0));
    const hash = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', der))));
    if (hash !== PIN) throw new ApiError(0, 'key_mismatch');
  }
  const key = await importSealingKey(me.sealing.keyId, me.sealing.publicKey);
  return seal(key, { purpose: 'mailbox', userId: me.id }, { host: secret.host, port: 993, username: secret.username, password: secret.password, gmailSub: me.googleId });
}
