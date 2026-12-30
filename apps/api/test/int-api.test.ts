/** The accounts service with real Postgres and mail server, a fake Google, and a real worker. */
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { createPool, type Pool } from '@mailbridge/core/db';
import { seal } from '@mailbridge/core/seal';
import { createEngine } from '../../worker/src/engine.ts';
import { createGmail } from '../../worker/src/gmail.ts';
import { createSourceOpener } from '../../worker/src/source.ts';
import { createStore } from '../../worker/src/store.ts';
import { createWorker } from '../../worker/src/worker.ts';
import { createDb, dovecotSource, imapClient, IMAP, mail, PRIVATE_KEY, sealingKey, until, unwrapperFrom } from '../../worker/test/helpers.ts';
import { appSecret, COURIER_PEM, courierKey } from '../../courier/test/helpers.ts';
import { fakeGoogle, person, PICTURE, type Person } from './fake-google.ts';
import { createGoogle, GMAIL_SCOPES, type GoogleOptions } from '../src/google.ts';
import { buildServer } from '../src/server.ts';
import { createApiStore } from '../src/store.ts';

const ORIGIN = 'https://mail.example.org'; const API = 'https://mail-api.example.org';
let db: Awaited<ReturnType<typeof createDb>>; let g: Awaited<ReturnType<typeof fakeGoogle>>;
let app: ReturnType<typeof buildServer>; let apiPool: Pool; let workerPool: Pool; let worker: ReturnType<typeof createWorker>;
let googleOptions: GoogleOptions;
const logs: string[] = [];
/** On for nobody, except in the test about it. */
const appPasswords: NonNullable<Parameters<typeof buildServer>[0]['appPasswords']> = { sealingKey: courierKey, pem: COURIER_PEM, only: new Set<string>() };
const log = (e: string, f?: object) => { logs.push(`${e} ${JSON.stringify(f ?? {})}`); };

before(async () => {
  [db, g] = await Promise.all([createDb(), fakeGoogle()]);
  apiPool = createPool(db.apiUrl, 10); workerPool = createPool(db.workerUrl, 10);
  app = buildServer({ origin: ORIGIN, apiOrigin: API, earlyAccess: new Set(['early@gmail.example']), log, sealingKey, sealingKeyPem: 'PEM', appPasswords, clientIpHeader: 'cf-connecting-ip', perMinute: 100, store: createApiStore(apiPool, randomBytes(32)),
    google: createGoogle(googleOptions = { clientId: 'client', clientSecret: 's', redirectUri: `${API}/callback`, tokenUrl: `${g.url}/token`, revokeUrl: `${g.url}/revoke`, fetch: g.fetch, picturesFrom: 0 }) });
  const store = createStore(workerPool, { retrySpeedup: 600 });
  const gmail = createGmail({ clientId: 'c', clientSecret: 's', userInfoUrl: `${g.url}/userinfo`, apiUrl: g.url, tokenUrl: `${g.url}/token`, revokeUrl: `${g.url}/revoke` });
  worker = createWorker({ store, log, engine: createEngine({ store, gmail, hashKey: Buffer.alloc(32) }), gmail, open: createSourceOpener(await dovecotSource()),
    unwrapper: await unwrapperFrom(PRIVATE_KEY), tickMs: 50, pollSeconds: 1, pushWaitMs: 300, revokeMs: 100, perHost: 100 });
  await worker.start();
});
after(async () => { await worker?.stop(); await app?.close(); g?.close(); await apiPool?.end(); await workerPool?.end(); await db?.drop(); });

/** A browser: keeps cookies, sends the site's own Origin. */
function browser(ip = `198.51.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`) {
  const jar = new Map<string, string>(); const setCookies: string[] = [];
  const call = async (method: string, url: string, payload?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.inject({ method: method as 'GET', url, headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), 'cf-connecting-ip': ip, ...(method === 'GET' ? {} : { origin: ORIGIN }), ...headers }, ...(payload !== undefined ? { payload: payload as object } : {}) });
    for (const c of [res.headers['set-cookie'] ?? []].flat()) { setCookies.push(c); const [pair] = c.split(';'); const [k, ...v] = pair!.split('='); if (v.join('=')) jar.set(k!, v.join('=')); else jar.delete(k!); }
    return { status: res.statusCode, headers: res.headers, body: res.body, json: () => JSON.parse(res.body) };
  };
  /** Google's side: approve, then follow the way back. */
  const approve = async (location: string, who: Person, o: { scopes?: string[]; claims?: object; state?: string } = {}) => {
    const q = new URL(location).searchParams; const code = randomUUID();
    g.codes.set(code, { who, nonce: q.get('nonce')!, challenge: q.get('code_challenge')!, scopes: o.scopes ?? q.get('scope')!.split(' '), ...(o.claims ? { claims: o.claims } : {}) });
    const res = await call('GET', `/callback?code=${code}&state=${o.state ?? q.get('state')}`);
    return new URL(String(res.headers.location)).searchParams.get('problem');
  };
  const signIn = async (who: Person, o?: Parameters<typeof approve>[2]) => approve(String((await call('GET', '/auth/google')).headers.location), who, o);
  const connect = async (who: Person, o?: Parameters<typeof approve>[2]) => {
    const r = (await call('POST', '/api/gmail/connect')).json(); return r.waitlist ? 'waitlist' : approve(r.url, who, o);
  };
  return { call, approve, signIn, connect, jar, setCookies };
}
async function member() {
  const who = person(); const b = browser();
  assert.equal(await b.signIn(who), null); assert.equal(await b.connect(who), null);
  const id = (await b.call('GET', '/api/me')).json().id as string;
  const box = (password = IMAP.password, username = `u${randomUUID()}`) => seal(sealingKey, { purpose: 'mailbox', userId: id }, { host: 'imap.mailbridge-tests.com', port: 993, username, password, gmailSub: who.sub });
  const boxes = async () => (await b.call('GET', '/api/me')).json().mailboxes as { id: string; state: string; error: string | null; checkedAt: string | null; delivered: number }[];
  return { ...b, who, id, box, boxes };
}

test('from sign-up to delivered mail to a deleted account', async () => {
  const m = await member(); const username = `u${randomUUID()}`; const password = IMAP.password;
  const sealedBox = await m.box(password, username);
  const added = await m.call('POST', '/api/mailboxes', { sealed: sealedBox, name: 'me@school.example', label: 'School' });
  assert.equal(added.status, 201); const { id } = added.json();
  await until('first check', async () => (await m.boxes())[0]!.checkedAt !== null);
  const c = await imapClient(username);
  await c.append('INBOX', mail('one'));
  await until('delivered', () => g.imports.length === 1);
  const label = g.labels.find((l) => l.name === 'School')!;
  assert.deepEqual(g.imports[0]!.labels, ['INBOX', 'UNREAD', label.id]);
  assert.equal(g.imports[0]!.token, `rt-${m.who.sub}`);

  // The user deletes the label in Gmail: it is made again and nothing is lost.
  g.labels.length = 0;
  await c.append('INBOX', mail('two'));
  await until('delivered after the label was deleted', () => g.imports.length === 2);
  assert.equal(g.labels[0]!.name, 'School');

  // Pause and resume.
  await m.call('PATCH', `/api/mailboxes/${id}`, { paused: true });
  await new Promise((r) => setTimeout(r, 800));
  await c.append('INBOX', mail('three'));
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(g.imports.length, 2);
  await m.call('PATCH', `/api/mailboxes/${id}`, { paused: false });
  await until('delivered after resuming', () => g.imports.length === 3);
  c.close();

  const exported = (await m.call('GET', '/api/export')).body;
  assert.match(exported, /me@school\.example/); assert.ok(!exported.includes('mb1.') && !exported.includes(username));

  assert.equal((await m.call('DELETE', '/api/me')).status, 200);
  assert.equal((await m.call('GET', '/api/me')).status, 401);
  await until('permission handed back', () => g.revoked.includes(`rt-${m.who.sub}`));
  await until('nothing left', async () => {
    const { rows: tables } = await db.admin.query(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')`);
    for (const { relname } of tables) {
      const { rows } = await db.admin.query(`SELECT count(*)::int AS n FROM "${relname}" t WHERE t::text LIKE ANY($1)`, [[m.id, id, m.who.sub, username].map((x) => `%${x}%`)]);
      if (rows[0].n) return false;
    }
    return true;
  }, 5000);
});

test('a wrong password is reported after one try, and a new one fixes it', async () => {
  const m = await member(); const username = `u${randomUUID()}`;
  assert.equal((await m.call('POST', '/api/mailboxes', { sealed: await m.box(), name: 'x', protocol: 'smtp' })).status, 400);
  const { id } = (await m.call('POST', '/api/mailboxes', { sealed: await m.box('wrong', username), name: 'x', protocol: 'pop' })).json();
  const protocol = async () => (await m.call('GET', '/api/me')).json().mailboxes[0].protocol;
  assert.equal(await protocol(), 'pop');
  await until('refused', async () => (await m.boxes())[0]!.state === 'needs_password');
  assert.equal(logs.filter((l) => l.includes(id) && l.includes('login')).length, 1);
  await m.call('PATCH', `/api/mailboxes/${id}`, { paused: false });
  assert.equal((await m.boxes())[0]!.state, 'needs_password'); // can't skip the password
  assert.equal((await m.call('PUT', `/api/mailboxes/${id}/password`, { sealed: await m.box(undefined, username) })).status, 200);
  await until('working', async () => { const [b] = await m.boxes(); return b!.state === 'active' && b!.checkedAt !== null; });
  assert.equal(await protocol(), 'imap'); // what it is now
});

test('a mailbox pointed at another account starts there, without copying old mail', async () => {
  const m = await member(); const [a, b] = [`u${randomUUID()}`, `u${randomUUID()}`];
  const [ca, cb] = await Promise.all([imapClient(a), imapClient(b)]);
  await cb.append('INBOX', mail('before joining'), [], new Date(Date.now() - 864e5));
  const { id } = (await m.call('POST', '/api/mailboxes', { sealed: await m.box(undefined, a), name: 'x' })).json();
  await until('checked', async () => (await m.boxes())[0]!.checkedAt !== null);
  const mine = () => g.imports.filter((i) => i.token === `rt-${m.who.sub}`).map((i) => /Subject: (.*)\r/.exec(i.raw)![1]);
  await ca.append('INBOX', mail('from a')); await until('a', () => mine().length === 1);
  await m.call('PUT', `/api/mailboxes/${id}/password`, { sealed: await m.box(undefined, b) });
  await cb.append('INBOX', mail('from b')); await until('b', () => mine().length === 2);
  assert.deepEqual(mine(), ['mfrom a', 'mfrom b']);
  ca.close(); cb.close();
});

test('nothing works signed out, and other sites are refused', async () => {
  const id = randomUUID(); const b = browser();
  const routes: [string, string, unknown?][] = [['GET', '/api/me'], ['GET', '/api/picture'], ['GET', '/api/export'], ['DELETE', '/api/me'], ['POST', '/api/logout', {}], ['POST', '/api/gmail/connect'], ['POST', '/api/gmail/disconnect'],
    ['POST', '/api/mailboxes', {}], ['PUT', `/api/mailboxes/${id}/password`, {}], ['PATCH', `/api/mailboxes/${id}`, {}], ['DELETE', `/api/mailboxes/${id}`]];
  for (const [method, url, payload] of routes) assert.equal((await b.call(method, url, payload)).status, 401, `${method} ${url}`);
  const m = await member();
  for (const [method, url, payload] of routes) {
    if (method === 'GET') continue;
    for (const origin of ['https://evil.example', 'null', '']) assert.equal((await m.call(method, url, payload, { origin })).status, 403, `${method} ${url} from ${origin}`);
  }
  assert.equal((await m.call('GET', '/api/me')).status, 200);
});

test('one user cannot reach another user’s mailbox', async () => {
  const [a, b] = await Promise.all([member(), member()]);
  const { id } = (await a.call('POST', '/api/mailboxes', { sealed: await a.box(), name: 'x' })).json();
  assert.equal((await b.call('PATCH', `/api/mailboxes/${id}`, { name: 'mine now' })).status, 404);
  assert.equal((await b.call('PUT', `/api/mailboxes/${id}/password`, { sealed: await b.box() })).status, 404);
  assert.equal((await b.call('DELETE', `/api/mailboxes/${id}`)).status, 404);
  assert.deepEqual(await b.boxes(), []); assert.equal((await a.boxes()).length, 1);
  // A's locked password put on B's account can't be opened: it is bound to A.
  const stolen = (await db.admin.query('SELECT sealed FROM mailbox_credentials WHERE mailbox_id = $1', [id])).rows[0].sealed;
  await b.call('POST', '/api/mailboxes', { sealed: stolen, name: 'y' });
  await until('refused', async () => (await b.boxes())[0]!.error !== null);
  assert.equal((await b.boxes())[0]!.checkedAt, null);
});

test('sign-in can only be finished by the browser that started it', async () => {
  const [a, b] = [browser(), browser()]; const who = person();
  const url = String((await a.call('GET', '/auth/google')).headers.location);
  assert.equal(await b.approve(url, who), 'link_expired');
  assert.equal(await a.approve(url, who, { state: 'x' }), 'link_expired');
  assert.equal(await a.approve(url, who), null);
  assert.equal(await a.approve(url, who), 'link_expired'); // used once
  for (const claims of [{ nonce: 'x' }, { aud: 'x' }, { iss: 'https://evil.example' }, { exp: 1 }, { email_verified: false }]) assert.equal(await browser().signIn(person(), { claims }), 'google_failed', JSON.stringify(claims));
});

test('Gmail must be the same account, with both permissions', async () => {
  const who = person(); const b = browser(); await b.signIn(who);
  const state = async () => (await b.call('GET', '/api/me')).json().gmail;
  assert.equal(await b.connect(person()), 'wrong_account');
  assert.equal(await b.connect(who, { scopes: ['openid', 'email', GMAIL_SCOPES[0]!] }), 'permission_missing');
  assert.equal(await state(), 'none');
  assert.equal((await b.call('POST', '/api/mailboxes', { sealed: await seal(sealingKey, { purpose: 'mailbox', userId: who.sub }, {}), name: 'x' })).status, 409);
  assert.equal(await b.connect(who), null); assert.equal(await state(), 'connected');
  // Disconnecting and connecting again right away must not end the new permission.
  await b.call('POST', '/api/gmail/disconnect'); assert.equal(await state(), 'none');
  assert.equal(await b.connect(who), null); assert.equal(await state(), 'connected');
});

test('the Google picture is copied at sign-in, and never gets in the way of it', async () => {
  const who = person(); const b = browser(); const good = { ...g.picture };
  const shown = async () => (await b.call('GET', '/api/picture')).json().picture as string | null;
  const url = String((await b.call('GET', '/auth/google')).headers.location);
  assert.equal(new URL(url).searchParams.get('scope'), 'openid email profile');
  await b.signIn(who); assert.equal(await shown(), null);
  const data = `data:image/png;base64,${good.image.toString('base64')}`;
  await b.signIn({ ...who, picture: PICTURE }); assert.equal(await shown(), data);
  assert.equal((await b.call('GET', '/api/export')).json().user.picture, data);
  // Whatever goes wrong, people get in and the last good one stays.
  try {
    for (const bad of [{ status: 500 }, { type: 'image/svg+xml' }, { type: 'text/html' }, { image: Buffer.alloc(64 * 1024 + 1) }, { image: Buffer.alloc(0) }]) {
      Object.assign(g.picture, good, bad);
      assert.equal(await b.signIn({ ...who, picture: PICTURE }), null); assert.equal(await shown(), data, JSON.stringify(Object.keys(bad)));
    }
  } finally { Object.assign(g.picture, good); }
  for (const picture of ['http://lh3.googleusercontent.com/a', 'https://googleusercontent.com.evil.example/a', 'https://lh3.googleusercontent.com:8443/a', `${g.url}/picture`, 'nonsense']) {
    assert.equal(await b.signIn({ ...who, picture }), null); assert.equal(await shown(), data, picture);
  }
  await b.signIn(who); assert.equal(await shown(), null); // removed at Google
  // Only the api may see it, and it goes with the account.
  await assert.rejects(workerPool.query('SELECT * FROM pictures'), /permission denied/);
  await b.signIn({ ...who, picture: PICTURE }); await b.call('DELETE', '/api/me');
  assert.equal((await db.admin.query('SELECT count(*)::int AS n FROM pictures p LEFT JOIN users u ON u.id = p.user_id WHERE u.id IS NULL OR u.google_sub = $1', [who.sub])).rows[0].n, 0);
});

test('no picture before the day the privacy policy names', async () => {
  const who = { ...person(), picture: PICTURE }; const b = browser(); const shown = async () => (await b.call('GET', '/api/picture')).json().picture;
  googleOptions.picturesFrom = Date.now() + 60_000;
  try {
    const url = String((await b.call('GET', '/auth/google')).headers.location); assert.equal(new URL(url).searchParams.get('scope'), 'openid email');
    assert.equal(await b.approve(url, who), null); assert.equal(await shown(), null); // not even if Google sends one unasked
    googleOptions.picturesFrom = Date.now() - 1; assert.equal(await b.signIn(who), null); assert.ok(await shown());
  } finally { googleOptions.picturesFrom = 0; }
  delete googleOptions.picturesFrom; // the real date
  try { assert.equal(new URL(String((await b.call('GET', '/auth/google')).headers.location)).searchParams.get('scope'), Date.now() < Date.UTC(2027, 0, 3, 16) ? 'openid email' : 'openid email profile'); } finally { googleOptions.picturesFrom = 0; }
});

test('cookies, headers, old sessions and signing out', async () => {
  const who = person(); const b = browser(); await b.signIn(who);
  const session = b.setCookies.find((c) => c.startsWith('__Host-session='))!;
  for (const part of ['Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/']) assert.ok(session.includes(part));
  const token = b.jar.get('__Host-session')!;
  assert.equal((await db.admin.query('SELECT count(*)::int AS n FROM sessions WHERE token_hash = $1', [Buffer.from(token)])).rows[0].n, 0); // only a hash is kept
  const me = await b.call('GET', '/api/me');
  assert.equal(me.headers['cache-control'], 'no-store'); assert.match(String(me.headers['content-security-policy']), /default-src 'none'/);
  const other = browser(); await other.signIn(who);
  await b.call('POST', '/api/logout', { everywhere: true });
  assert.equal((await other.call('GET', '/api/me')).status, 401);
  b.jar.set('__Host-session', token); assert.equal((await b.call('GET', '/api/me')).status, 401);
  await other.signIn(who); await db.admin.query(`UPDATE sessions SET expires_at = now()`);
  assert.equal((await other.call('GET', '/api/me')).status, 401);
});

test('mail cannot be sent to another Gmail account, even by a hacked api', async () => {
  const [victim, attacker] = await Promise.all([member(), member()]); const username = `u${randomUUID()}`;
  const { id } = (await victim.call('POST', '/api/mailboxes', { sealed: await victim.box(undefined, username), name: 'x' })).json();
  await until('checked', async () => (await victim.boxes())[0]!.checkedAt !== null);
  // Everything the api is able to do: lock the attacker's permission under the victim's name.
  const swapped = await seal(sealingKey, { purpose: 'gmail-token', userId: victim.id }, { refreshToken: `rt-${attacker.who.sub}` });
  await apiPool.query('UPDATE gmail_credentials SET sealed = $2 WHERE user_id = $1', [victim.id, swapped]);
  await apiPool.query('UPDATE mailboxes SET secret_version = secret_version + 1, next_check_at = now() WHERE id = $1', [id]);
  const c = await imapClient(username); await c.append('INBOX', mail('private')); c.close();
  await until('noticed', async () => (await victim.boxes())[0]!.error === 'gmail_account_mismatch');
  assert.ok(!g.imports.some((i) => i.token === `rt-${attacker.who.sub}`));
});

test('a flood from one network is cut off', async () => {
  const b = browser('203.0.113.9'); const codes = await Promise.all(Array.from({ length: 105 }, () => b.call('GET', '/api/status')));
  assert.deepEqual([codes.filter((r) => r.status === 200).length, codes.filter((r) => r.status === 429).length], [100, 5]);
  assert.equal((await browser().call('GET', '/api/status')).status, 200);
});

test('only the site itself may read answers', async () => {
  const b = browser();
  for (const origin of [ORIGIN, 'https://evil.example']) {
    const r = await b.call('GET', '/api/status', undefined, { origin });
    assert.equal(r.headers['access-control-allow-origin'], ORIGIN);
  }
  assert.equal((await b.call('OPTIONS', '/api/mailboxes')).status, 204);
  assert.equal((await b.call('OPTIONS', '/api/mailboxes', undefined, { origin: 'https://evil.example' })).status, 403);
});

test('bad input is refused', async () => {
  const m = await member(); const ok = { sealed: await m.box(), name: 'x' };
  const bad: [object, string][] = [[{ ...ok, sealed: 'password123' }, 'invalid_sealed_password'], [{ ...ok, sealed: ok.sealed.replace(/^mb1\.[^.]+/, 'mb1.b3RoZXI') }, 'invalid_sealed_password'], [{ ...ok, name: '' }, 'invalid_name'],
    [{ ...ok, name: 'a\r\nb' }, 'invalid_name'], [{ ...ok, label: 'INBOX' }, 'invalid_label'], [{ ...ok, label: 'a//b' }, 'invalid_label'], [{ ...ok, includeDays: 3000 }, 'invalid_days'], [{ ...ok, password: 'x' }, 'invalid_request']];
  for (const [payload, error] of bad) { const r = await m.call('POST', '/api/mailboxes', payload); assert.deepEqual([r.status, r.json().error], [400, error]); }
  assert.equal((await m.call('POST', '/api/mailboxes', { ...ok, name: 'x'.repeat(20_000) })).status, 413);
  assert.equal((await m.call('DELETE', `/api/mailboxes/1'%20OR%201=1`)).status, 404);
});

test('limits: 3 mailboxes even at once, and 10 passwords an hour', async () => {
  const m = await member(); const sealed = await m.box('wrong');
  const all = await Promise.all(Array.from({ length: 6 }, () => m.call('POST', '/api/mailboxes', { sealed, name: 'x' })));
  assert.deepEqual(all.map((r) => r.status).sort(), [201, 201, 201, 409, 409, 409]);
  const { id } = (await m.boxes())[0]!; const codes = [];
  for (let i = 0; i < 5; i++) codes.push((await m.call('PUT', `/api/mailboxes/${id}/password`, { sealed })).status);
  assert.deepEqual(codes, [200, 200, 200, 200, 429]);
});

test('sign-ups per network are limited, and can be closed', async () => {
  const results = []; for (let i = 0; i < 31; i++) results.push(await browser(`2001:db8:0:1::${i}`).signIn(person()));
  assert.deepEqual([...new Set(results.slice(0, 30))], [null]); assert.equal(results[30], 'too_many_tries');
  const who = person(); await browser().signIn(who);
  await db.admin.query('UPDATE service SET signups_open = false');
  try {
    assert.equal(await browser().signIn(person()), 'signups_closed');
    assert.equal(await browser().signIn(who), null); // existing users still get in
    assert.equal(await browser().signIn({ sub: randomUUID(), email: 'Early@gmail.example' }), null);
  } finally { await db.admin.query('UPDATE service SET signups_open = true'); }
});

test('exactly one person gets the last place', async () => {
  const before = (await db.admin.query('SELECT * FROM service')).rows[0];
  const people = await Promise.all(Array.from({ length: 12 }, async () => { const who = person(); const b = browser(); await b.signIn(who); return { who, b }; }));
  await db.admin.query(`UPDATE users SET gmail_place = 'none' WHERE gmail_place = 'held'`);
  await db.admin.query('UPDATE service SET gmail_places = gmail_places_used + 1');
  try {
    const got = await Promise.all(people.map(({ who, b }) => b.connect(who)));
    assert.equal(got.filter((r) => r === null).length, 1); assert.equal(got.filter((r) => r === 'waitlist').length, 11);
    assert.equal((await people[0]!.b.call('GET', '/api/status')).json().placesLeft, false);
    const winner = people[got.indexOf(null)]!; const loser = people[got.indexOf('waitlist')]!;
    assert.equal((await loser.b.call('GET', '/api/me')).json().gmail, 'waitlist');
    // Leaving doesn't give the place back, because Google doesn't either. Coming back doesn't need a new one.
    await winner.b.call('POST', '/api/gmail/disconnect');
    assert.equal(await loser.b.connect(loser.who), 'waitlist'); assert.equal(await winner.b.connect(winner.who), null);
    // Too slow at Google, and someone else took it.
    await db.admin.query('UPDATE service SET gmail_places = gmail_places_used + 1');
    const url = (await loser.b.call('POST', '/api/gmail/connect')).json().url;
    await db.admin.query('UPDATE service SET gmail_places = gmail_places_used');
    assert.equal(await loser.b.approve(url, loser.who), 'waitlist');
    assert.ok(g.revoked.includes(`rt-${loser.who.sub}`));
    await db.admin.query('UPDATE service SET gmail_places = NULL'); g.revoked.length = 0;
    assert.equal(await loser.b.connect(loser.who), null);
  } finally { await db.admin.query('UPDATE service SET gmail_places = $1', [before.gmail_places]); }
});

test('a Gmail app password takes no place, and is off unless switched on', async () => {
  const who = person(); const b = browser(); assert.equal(await b.signIn(who), null);
  const put = async (sealed: unknown) => { const r = await b.call('PUT', '/api/gmail/app-password', { sealed }); return [r.status, r.json().error]; };
  const me = async () => (await b.call('GET', '/api/me')).json();
  const id = (await me()).id; const good = await appSecret(id, who.email);
  assert.equal((await me()).appSealing, null); assert.equal((await put(good))[0], 404);
  appPasswords.only = undefined;
  try {
    assert.deepEqual((await me()).appSealing, { keyId: courierKey.keyId, publicKey: COURIER_PEM });
    // Locked with the worker's key it would be readable by the worker, so it is refused.
    assert.equal((await put(await seal(sealingKey, { purpose: 'gmail-app-password', userId: id }, { address: who.email, password: IMAP.appPassword })))[0], 400);
    assert.equal((await put('abcdabcdabcdabcd'))[0], 400);
    const other = browser(); assert.equal((await other.call('PUT', '/api/gmail/app-password', { sealed: good })).status, 401);
    assert.deepEqual(await put(good), [200, undefined]);
    const now = await me(); assert.equal(now.gmail, 'connected'); assert.deepEqual(now.appPassword, { checkedAt: null, error: null });
    assert.ok(!(await b.call('GET', '/api/export')).body.includes('mb1.'));
    assert.equal((await db.admin.query('SELECT gmail_place FROM users WHERE id = $1', [id])).rows[0].gmail_place, 'none');
    // What the courier finds out shows up at once.
    await db.admin.query(`UPDATE gmail_app_credentials SET checked_at = now(), error = 'gmail_password_refused' WHERE user_id = $1`, [id]);
    assert.equal((await me()).gmail, 'revoked');
    assert.equal((await b.call('POST', '/api/gmail/disconnect')).status, 200); assert.equal((await me()).gmail, 'none'); assert.equal((await me()).appPassword, null);
    assert.equal(await b.connect(who), null); assert.deepEqual(await put(good), [409, 'gmail_already_connected']);
  } finally { appPasswords.only = new Set(); }
});

test('the api cannot read secrets back, and logs hold no personal data', async () => {
  for (const q of ['SELECT sealed FROM mailbox_credentials', 'SELECT sealed FROM gmail_credentials', 'SELECT sealed FROM pending_revocations', 'SELECT * FROM delivered', 'UPDATE service SET signups_open = true', 'UPDATE service SET gmail_places = 1000000'])
    await assert.rejects(apiPool.query(q), /permission denied/, q);
  assert.ok(logs.length > 10); assert.ok(!/@|password|rt-|mb1\./.test(logs.join('\n').replaceAll('needs_password', '')), logs.find((l) => /@|password|rt-|mb1\./.test(l)));
});
