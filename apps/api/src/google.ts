/** Google sign-in and the Gmail permission. Two separate steps, so people on the waitlist never see the Gmail one. */
import { createHash } from 'node:crypto';

export const GMAIL_SCOPES = ['https://www.googleapis.com/auth/gmail.insert', 'https://www.googleapis.com/auth/gmail.labels'];

export interface GoogleOptions {
  clientId: string; clientSecret: string; redirectUri: string;
  authUrl?: string; tokenUrl?: string; revokeUrl?: string; fetch?: typeof fetch;
}
export interface Identity { sub: string; email: string; scopes: string[]; refreshToken?: string }
export class GoogleError extends Error {}

export type Google = ReturnType<typeof createGoogle>;
export function createGoogle(o: GoogleOptions) {
  const http = o.fetch ?? fetch;
  return {
    /** hint: the signed-in user's address, so Google offers the right account. Only for the Gmail step. */
    authUrl(p: { state: string; nonce: string; verifier: string; gmailFor?: string }): string {
      return `${o.authUrl ?? 'https://accounts.google.com/o/oauth2/v2/auth'}?${new URLSearchParams({
        client_id: o.clientId, redirect_uri: o.redirectUri, response_type: 'code', state: p.state, nonce: p.nonce,
        code_challenge: createHash('sha256').update(p.verifier).digest('base64url'), code_challenge_method: 'S256',
        scope: ['openid', 'email', ...(p.gmailFor ? GMAIL_SCOPES : [])].join(' '),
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
      return { sub: c.sub, email: c.email, scopes: (t.scope ?? '').split(' '), ...(t.refresh_token ? { refreshToken: t.refresh_token } : {}) };
    },

    async revoke(refreshToken: string): Promise<void> {
      const res = await http(o.revokeUrl ?? 'https://oauth2.googleapis.com/revoke', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000), body: new URLSearchParams({ token: refreshToken }) });
      await res.body?.cancel();
    },
  };
}
