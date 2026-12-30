/** Google sign-in and the Gmail permission. Two separate steps, so people on the waitlist never see the Gmail one. */
import { createHash } from 'node:crypto';

export const GMAIL_SCOPES = ['https://www.googleapis.com/auth/gmail.insert', 'https://www.googleapis.com/auth/gmail.labels'];
const PICTURE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const PICTURE_BYTES = 64 * 1024;
/** The privacy policy announces pictures from this day, so nothing is asked for or kept before it. */
const PICTURES_FROM = Date.parse('2027-01-04T00:00:00+08:00');

export interface GoogleOptions {
  clientId: string; clientSecret: string; redirectUri: string;
  authUrl?: string; tokenUrl?: string; revokeUrl?: string; fetch?: typeof fetch;
  /** Tests only. */
  picturesFrom?: number;
}
/** picture: where Google keeps it. "profile" also brings the person's name, which is ignored on purpose. */
export interface Identity { sub: string; email: string; scopes: string[]; picture?: string; refreshToken?: string }
export interface Picture { type: string; image: Buffer }
export class GoogleError extends Error {}

export type Google = ReturnType<typeof createGoogle>;
export function createGoogle(o: GoogleOptions) {
  const http = o.fetch ?? fetch; const pictures = () => Date.now() >= (o.picturesFrom ?? PICTURES_FROM);
  return {
    /** hint: the signed-in user's address, so Google offers the right account. Only for the Gmail step. */
    authUrl(p: { state: string; nonce: string; verifier: string; gmailFor?: string }): string {
      return `${o.authUrl ?? 'https://accounts.google.com/o/oauth2/v2/auth'}?${new URLSearchParams({
        client_id: o.clientId, redirect_uri: o.redirectUri, response_type: 'code', state: p.state, nonce: p.nonce,
        code_challenge: createHash('sha256').update(p.verifier).digest('base64url'), code_challenge_method: 'S256',
        scope: ['openid', 'email', ...(p.gmailFor ? GMAIL_SCOPES : pictures() ? ['profile'] : [])].join(' '),
        ...(p.gmailFor ? { access_type: 'offline', prompt: 'consent', login_hint: p.gmailFor } : { prompt: 'select_account' }),
      })}`;
    },

    async exchange(code: string, verifier: string, nonce: string): Promise<Identity> {
      const res = await http(o.tokenUrl ?? 'https://oauth2.googleapis.com/token', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
        body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: o.clientId, client_secret: o.clientSecret, redirect_uri: o.redirectUri }),
      }).catch(() => { throw new GoogleError('unreachable'); });
      const t = await res.json().catch(() => ({})) as { id_token?: unknown; scope?: string; refresh_token?: string };
      if (!res.ok || typeof t.id_token !== 'string') throw new GoogleError('refused');
      // Comes straight from Google over TLS, so Google's docs allow skipping the signature. Everything else is checked.
      let c: Record<string, unknown>;
      try { c = JSON.parse(Buffer.from(t.id_token.split('.')[1] ?? '', 'base64url').toString()); } catch { throw new GoogleError('bad_token'); }
      if (c.iss !== 'https://accounts.google.com' && c.iss !== 'accounts.google.com') throw new GoogleError('bad_token');
      if (c.aud !== o.clientId || c.nonce !== nonce || typeof c.exp !== 'number' || c.exp * 1000 < Date.now()) throw new GoogleError('bad_token');
      if (typeof c.sub !== 'string' || !c.sub || typeof c.email !== 'string' || c.email_verified !== true) throw new GoogleError('bad_token');
      return { sub: c.sub, email: c.email, scopes: (t.scope ?? '').split(' '), ...(pictures() && typeof c.picture === 'string' && c.picture ? { picture: c.picture } : {}), ...(t.refresh_token ? { refreshToken: t.refresh_token } : {}) };
    },

    /** Only a decoration, so it never fails: null means there is nothing we can use. */
    async picture(address: string): Promise<Picture | null> {
      try {
        const url = new URL(address);
        if (url.protocol !== 'https:' || url.port || !url.hostname.endsWith('.googleusercontent.com')) return null;
        const res = await http(url.href, { redirect: 'error', signal: AbortSignal.timeout(3000) });
        const type = res.headers.get('content-type') ?? '';
        if (!res.ok || !res.body || !PICTURE_TYPES.includes(type)) { await res.body?.cancel(); return null; }
        const parts: Uint8Array[] = []; let size = 0;
        for await (const part of res.body) { size += part.length; if (size > PICTURE_BYTES) return null; parts.push(part); }
        return size ? { type, image: Buffer.concat(parts) } : null;
      } catch { return null; }
    },

    async revoke(refreshToken: string): Promise<void> {
      const res = await http(o.revokeUrl ?? 'https://oauth2.googleapis.com/revoke', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000), body: new URLSearchParams({ token: refreshToken }) });
      await res.body?.cancel();
    },
  };
}
