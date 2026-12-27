/**
 * Tries the engine's delivery code against real Gmail, with generated messages only.
 * Needs google-client.json. Run: npm run google-proof, then open http://localhost:8787
 * The Gmail permission is kept in google-client-token.json (owner-only, ignored by git) for later runs.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { createGmail } from '../apps/worker/src/gmail.ts';

const root = new URL('../', import.meta.url);
const tokenFile = new URL('google-client-token.json', root);
const client = JSON.parse(readFileSync(new URL('google-client.json', root), 'utf8')).web as { client_id: string; client_secret: string };
const REDIRECT = 'http://localhost:8787/callback';
const INSERT = 'https://www.googleapis.com/auth/gmail.insert';
const LABELS = 'https://www.googleapis.com/auth/gmail.labels';
const LABEL = 'Mailbridge test';

type Tokens = { access_token: string; refresh_token?: string; scope?: string; expires_in?: number; refresh_token_expires_in?: number; error?: string };
async function token(params: Record<string, string>): Promise<Tokens> {
  const res = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ client_id: client.client_id, client_secret: client.client_secret, ...params }) });
  const data = await res.json() as Tokens;
  if (!res.ok) throw new Error(`Google refused the token request: ${data.error}`);
  return data;
}

function signIn(): Promise<string> {
  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: client.client_id, redirect_uri: REDIRECT, response_type: 'code', scope: `${INSERT} ${LABELS}`, state,
    access_type: 'offline', prompt: 'consent select_account',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
  })}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { server.close(); reject(new Error('Nobody signed in within 55 minutes')); }, 55 * 60_000);
    const server = createServer(async (req, res) => {
      const at = new URL(req.url ?? '/', 'http://localhost:8787');
      const say = (code: number, text: string) => { res.writeHead(code, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' }); res.end(text); };
      if (at.pathname === '/') { res.writeHead(302, { location: url, connection: 'close' }); res.end(); return; }
      if (at.pathname !== '/callback') return say(404, 'Not found');
      if (at.searchParams.get('state') !== state) return say(400, 'This sign-in link is out of date. Open http://localhost:8787 again.');
      const code = at.searchParams.get('code');
      if (!code) { console.log('sign-in not completed:', at.searchParams.get('error')); return say(400, 'Not allowed. Open http://localhost:8787 to try again.'); }
      try {
        const t = await token({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier });
        const granted = (t.scope ?? '').split(' ');
        if (!granted.includes(INSERT) || !granted.includes(LABELS)) return say(400, 'Both boxes need to be ticked. Open http://localhost:8787 to try again.');
        if (!t.refresh_token) return say(400, 'Google gave no lasting permission. Open http://localhost:8787 to try again.');
        writeFileSync(tokenFile, JSON.stringify({ refresh_token: t.refresh_token, granted_at: new Date().toISOString() }), { mode: 0o600 });
        console.log('signed in; permission lasts', t.refresh_token_expires_in ? `${(t.refresh_token_expires_in / 86400).toFixed(1)} days` : 'with no stated end');
        say(200, 'Connected. You can close this tab.');
        clearTimeout(timer); server.close(); resolve(t.refresh_token);
      } catch (e) { console.log(String(e)); say(500, 'That did not work. Open http://localhost:8787 to try again.'); }
    });
    server.once('error', reject);
    server.listen(8787, '127.0.0.1', () => console.log('waiting for sign-in at http://localhost:8787'));
  });
}

const refresh = existsSync(tokenFile) ? JSON.parse(readFileSync(tokenFile, 'utf8')).refresh_token as string : await signIn();
const access = (await token({ grant_type: 'refresh_token', refresh_token: refresh })).access_token;

async function api(path: string, body?: unknown) {
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${access}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json() as any;
  if (!res.ok) throw new Error(`Gmail ${path.split('/')[0]}: ${res.status} ${data.error?.message}`);
  return data;
}
const existing = (await api('labels')).labels.find((l: { name: string }) => l.name === LABEL);
const label: string = (existing ?? await api('labels', { name: LABEL })).id;
const count = async () => (await api(`labels/${label}`)).messagesTotal as number;

// The engine throws Google's answer away; keep a copy here to see what Gmail did with each message.
type Answer = { status: number; id?: string; threadId?: string; labelIds?: string[]; error?: { message?: string } };
const seen = new AsyncLocalStorage<{ answer?: Answer }>();
const gmail = createGmail({ clientId: client.client_id, clientSecret: client.client_secret, fetch: (async (u, i) => {
  const res = await fetch(u, i); const slot = seen.getStore();
  if (slot && String(u).includes('/import')) slot.answer = { status: res.status, ...await res.clone().json().catch(() => ({})) };
  return res;
}) as typeof fetch });

const run = randomUUID().slice(0, 8);
function message(o: { subject: string; id?: string | null; body?: string; date?: Date; from?: string; attachment?: number }): Buffer {
  const id = o.id === undefined ? `<${randomUUID()}@mailbridge.invalid>` : o.id;
  const head = [`From: ${o.from ?? 'Mailbridge test <test@mailbridge.invalid>'}`, 'To: undisclosed-recipients:;', `Subject: =?UTF-8?B?${Buffer.from(`[${run}] ${o.subject}`).toString('base64')}?=`, `Date: ${(o.date ?? new Date()).toUTCString().replace('GMT', '+0000')}`, ...(id ? [`Message-ID: ${id}`] : []), 'MIME-Version: 1.0'];
  const text = `${o.body ?? 'Generated by the Mailbridge test. Safe to delete. 測試郵件'}\r\n`;
  if (!o.attachment) return Buffer.from([...head, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: 8bit', '', text].join('\r\n'));
  const file = randomBytes(o.attachment).toString('base64').replace(/.{76}/g, '$&\r\n');
  return Buffer.from([...head, 'Content-Type: multipart/mixed; boundary=b1', '', '--b1', 'Content-Type: text/plain; charset=UTF-8', '', text, '--b1', 'Content-Type: application/octet-stream; name=random.bin', 'Content-Disposition: attachment; filename=random.bin', 'Content-Transfer-Encoding: base64', '', file, '--b1--', ''].join('\r\n'));
}
async function send(raw: Buffer, labels: string[] = []) {
  const slot: { answer?: Answer } = {}; const start = performance.now();
  const chunks = function* () { for (let i = 0; i < raw.length; i += 65536) yield raw.subarray(i, i + 65536); };
  const error = await seen.run(slot, () => gmail.deliver('me', refresh, { content: Readable.from(chunks()), labelIds: [label, 'UNREAD', ...labels] }, AbortSignal.timeout(120_000))).then(() => undefined, (e) => `${e.kind}/${e.code}`);
  return { ms: Math.round(performance.now() - start), failed: error, answer: slot.answer, id: slot.answer?.id };
}
const show = (name: string, r: Awaited<ReturnType<typeof send>>) => console.log(`${name}: ${r.failed ? `FAILED ${r.failed}, Google said ${r.answer?.status} ${r.answer?.error?.message}` : 'ok'}, ${r.ms} ms, labels ${(r.answer?.labelIds ?? []).map((l) => (l === label ? 'TEST' : l)).join(',')}`);

const before = await count();
const one = [];
for (let i = 1; i <= 5; i++) one.push(await send(message({ subject: `one by one ${i}` })));
one.forEach((r, i) => show(`one by one ${i + 1}`, r));

const t = performance.now();
const many = await Promise.all(Array.from({ length: 8 }, (_, i) => send(message({ subject: `together ${i + 1}` }))));
console.log(`8 together: ${many.filter((r) => !r.failed).length} ok in ${Math.round(performance.now() - t)} ms`, many.filter((r) => r.failed).map((r) => r.failed));

const twice = message({ subject: 'same message sent twice' });
const a = await send(twice); const b = await send(twice);
show('first copy', a); show('second copy', b); console.log('same Gmail id for both copies:', a.id === b.id);

show('no Message-ID', await send(message({ subject: 'no Message-ID', id: null })));
show('dated last year', await send(message({ subject: 'dated last year', date: new Date(Date.now() - 365 * 864e5) })));
show('inbox, ordinary', await send(message({ subject: 'should be in the inbox' }), ['INBOX']));
show('inbox, spam test text', await send(message({ subject: 'spam test', body: 'XJS*C4JDBQADN1.NSBN3*2IDNEN*GTUBE-STANDARD-ANTI-UBE-TEST-EMAIL*C.34X' }), ['INBOX']));
show('20 MB attachment', await send(message({ subject: '20 MB attachment', attachment: 20 * 2 ** 20 })));

const sent = 5 + 8 + 2 + 5;
console.log(`sent ${sent}; the label grew by ${await count() - before} (Gmail may leave spam out of this number)`);
