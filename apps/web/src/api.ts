import { importSealingKey, seal } from '@mailbridge/core/seal';
import { parseAppPassword } from '@mailbridge/core/app-password';

export const API: string = import.meta.env.VITE_API_URL || 'http://localhost:8787';
const PIN: string | undefined = import.meta.env.VITE_KEY_PIN;
const COURIER_PIN: string | undefined = import.meta.env.VITE_COURIER_KEY_PIN;

export interface Box {
  id: string; name: string; label: string | null; state: 'active' | 'paused' | 'needs_password'; error: string | null;
  checkedAt: string | null; delivered: number; failed: number; createdAt: string;
}
interface PublicKey { keyId: string; publicKey: string }
export interface Me {
  id: string; googleId: string; email: string; gmail: 'none' | 'waitlist' | 'connected' | 'revoked'; sealing: PublicKey; mailboxes: Box[];
  /** Set for people who use an app password. checkedAt stays null until it has been tried. */
  appPassword?: { checkedAt: string | null; error: string | null } | null;
  /** The courier's key, if app passwords are switched on for this person. */
  appSealing?: PublicKey | null;
}
/** A site that checks the first key must also know the second, or it doesn't offer this. */
export const appPasswords = (me: Me) => !!me.appSealing && (!!COURIER_PIN || !PIN);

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
async function checkedKey(k: PublicKey, pin: string | undefined) {
  if (pin) {
    const der = Uint8Array.from(atob(k.publicKey.replace(/-----[^-]+-----|\s/g, '')), (c) => c.charCodeAt(0));
    const hash = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', der))));
    if (hash !== pin) throw new ApiError(0, 'key_mismatch');
  }
  return importSealingKey(k.keyId, k.publicKey);
}
export async function lock(me: Me, secret: { host: string; username: string; password: string }): Promise<string> {
  const key = await checkedKey(me.sealing, PIN);
  return seal(key, { purpose: 'mailbox', userId: me.id }, { host: secret.host, port: 993, username: secret.username, password: secret.password, gmailSub: me.googleId, gmailAddress: me.email });
}
/** Locked for the courier, so not even the program that fetches mail can open it. */
export async function lockApp(me: Me, typed: string): Promise<string> {
  let password: string;
  try { password = parseAppPassword(typed); } catch { throw new ApiError(0, 'invalid_app_password'); }
  if (!me.appSealing || !appPasswords(me)) throw new ApiError(0, 'key_mismatch');
  return seal(await checkedKey(me.appSealing, COURIER_PIN), { purpose: 'gmail-app-password', userId: me.id }, { address: me.email, password });
}
