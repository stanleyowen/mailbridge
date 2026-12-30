/** Stands in for Google sign-in and the parts of Gmail the engine uses. */
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export type Person = { sub: string; email: string; picture?: string };
export const PICTURE = 'https://lh3.googleusercontent.com/a/picture=s96-c';
export const person = (): Person => { const id = randomUUID(); return { sub: id, email: `${id}@gmail.example` }; };

/** Signs in whoever `next` says, and plays the parts of Gmail the engine uses. */
export async function fakeGoogle(autoApprove?: Person) {
  const g = {
    url: '', codes: new Map<string, { who: Person; nonce: string; challenge: string; scopes: string[]; claims?: object }>(), revoked: [] as string[],
    labels: [] as { id: string; name: string }[], imports: [] as { token: string; labels: string[]; raw: string }[], close: () => {},
    picture: { status: 200, type: 'image/png', image: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4v6/iQ14FQ1PUCSObaQA1oQa0kDAA0QAAAABJRU5ErkJggg==', 'base64') },
    /** Answers for Google's picture server, so the real address check stays in use. Everything else goes out as usual. */
    fetch: (async (url, init) => String(url) === PICTURE ? new Response(g.picture.image, { status: g.picture.status, headers: { 'content-type': g.picture.type } }) : fetch(url, init)) as typeof fetch,
  };
  const server = createServer((req, res) => {
    if (autoApprove && req.url?.startsWith('/auth?')) { // the consent page, for trying the site by hand
      const q = new URL(req.url, 'http://x').searchParams; const code = randomUUID();
      g.codes.set(code, { who: autoApprove, nonce: q.get('nonce')!, challenge: q.get('code_challenge')!, scopes: q.get('scope')!.split(' ') });
      res.writeHead(302, { location: `${q.get('redirect_uri')}?${new URLSearchParams({ code, state: q.get('state')! })}` }).end(); return;
    }
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c)).on('end', () => {
      const text = Buffer.concat(chunks).toString(); const form = new URLSearchParams(text);
      const json = (status: number, v: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(v));
      if (req.url === '/token' && form.get('grant_type') === 'authorization_code') {
        const c = g.codes.get(form.get('code')!); g.codes.delete(form.get('code')!);
        if (!c || createHash('sha256').update(form.get('code_verifier')!).digest('base64url') !== c.challenge) return json(400, { error: 'invalid_grant' });
        const claims = { iss: 'https://accounts.google.com', aud: 'client', exp: Date.now() / 1000 + 60, nonce: c.nonce, email_verified: true, ...c.who, ...c.claims };
        return json(200, { access_token: 'a', scope: c.scopes.join(' '), id_token: `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`, ...(c.scopes.some((s) => s.includes('/gmail.')) ? { refresh_token: `rt-${c.who.sub}` } : {}) });
      }
      if (req.url === '/token') return g.revoked.includes(form.get('refresh_token')!) ? json(400, { error: 'invalid_grant' }) : json(200, { access_token: form.get('refresh_token'), expires_in: 3600 });
      if (req.url === '/userinfo') return json(200, { sub: req.headers.authorization!.slice('Bearer rt-'.length) });
      if (req.url === '/revoke') { g.revoked.push(form.get('token')!); return json(200, {}); }
      if (req.url?.endsWith('/labels')) {
        if (req.method === 'GET') return json(200, { labels: g.labels });
        const l = { id: `Label_${randomUUID()}`, name: JSON.parse(text).name }; g.labels.push(l); return json(200, l);
      }
      const labels = JSON.parse(/\{"labelIds.*?\}/.exec(text)![0]).labelIds as string[];
      const bad = labels.find((l) => l.startsWith('Label_') && !g.labels.some((x) => x.id === l));
      if (bad) return json(400, { error: { message: `Invalid label: ${bad}`, errors: [{ reason: 'invalidArgument' }] } });
      g.imports.push({ token: req.headers.authorization!.slice(7), labels, raw: text }); json(200, { id: 'x' });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  g.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  g.close = () => { server.closeAllConnections(); server.close(); };
  return g;
}
