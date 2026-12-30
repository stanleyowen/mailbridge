/** App passwords from the website's request to the message in the inbox, with real database rights and a real mail server. */
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { Readable } from 'node:stream';
import { after, before, test } from 'node:test';
import { createPool, type Pool } from '@mailbridge/core/db';
import { seal } from '@mailbridge/core/seal';
import { createApiStore } from '../../api/src/store.ts';
import { createCourierClient } from '../../worker/src/courier.ts';
import { createEngine } from '../../worker/src/engine.ts';
import { createGmail } from '../../worker/src/gmail.ts';
import { createSourceOpener } from '../../worker/src/source.ts';
import { createStore } from '../../worker/src/store.ts';
import { createWorker } from '../../worker/src/worker.ts';
import { createDb, dovecotSource, imapClient, IMAP, mail, PRIVATE_KEY, sealingKey, until, unwrapperFrom } from '../../worker/test/helpers.ts';
import { CourierError, type OpenBox } from '../src/box.ts';
import { appSecret, dovecotBox, startCourier, TOKEN } from './helpers.ts';

let db: Awaited<ReturnType<typeof createDb>>; let courier: Awaited<ReturnType<typeof startCourier>>; let apiPool: Pool; let workerPool: Pool;
let api: ReturnType<typeof createApiStore>; let worker: ReturnType<typeof createWorker>; let real: OpenBox;
const logs: string[] = []; const log = (e: string, f?: object) => { logs.push(`${e} ${JSON.stringify(f ?? {})}`); };
/** Set in a test to make "Gmail" misbehave. */
let trouble: ((next: ReturnType<OpenBox>) => ReturnType<OpenBox>) | undefined;

before(async () => {
  [db, real] = await Promise.all([createDb(), dovecotBox()]);
  apiPool = createPool(db.apiUrl, 5); workerPool = createPool(db.workerUrl, 10); api = createApiStore(apiPool, randomBytes(32));
  courier = await startCourier(db.courierUrl, { log, retryLoginMs: 50, open: (s) => (trouble ? trouble(real(s)) : real(s)) });
  const store = createStore(workerPool, { retrySpeedup: 600 }); const gmail = createGmail({ clientId: 'c', clientSecret: 's', fetch: () => { throw new Error('Google must not be asked'); } });
  worker = createWorker({ store, log, gmail, engine: createEngine({ store, gmail, hashKey: Buffer.alloc(32) }), open: createSourceOpener(await dovecotSource()), courier: createCourierClient({ url: courier.url, token: TOKEN }),
    unwrapper: await unwrapperFrom(PRIVATE_KEY), tickMs: 50, pollSeconds: 1, pushWaitMs: 300, perHost: 100 });
  await worker.start();
});
after(async () => { await worker?.stop(); await courier?.stop(); await apiPool?.end(); await workerPool?.end(); await db?.drop(); });

async function person(o: { password?: string } = {}) {
  const address = `${randomUUID()}@gmail.example`; const sub = randomUUID();
  const id = (await api.signUp(sub, address))!;
  const save = async (password?: string, to = address) => api.saveAppPassword(id, await appSecret(id, to, password));
  assert.equal(await save(o.password), true);
  const state = async () => (await api.userBySub(sub))!;
  const addBox = async (extra: object = { gmailAddress: address, gmailSub: sub }) => {
    const username = `u${randomUUID()}`;
    const r = await api.addMailbox(id, { name: 'me@school.example', label: 'School', includeDays: 0, protocol: 'imap', sealed: await seal(sealingKey, { purpose: 'mailbox', userId: id }, { host: 'imap.mailbridge-tests.com', port: 993, username, password: IMAP.password, ...extra }) });
    assert.ok(typeof r === 'object'); return { id: r.id, username };
  };
  const box = async () => (await api.mailboxes(id))[0]!;
  return { id, sub, address, save, state, addBox, box };
}
/** What is in the person's "Gmail". */
async function inbox(address: string, path = 'INBOX') {
  const c = await imapClient(address);
  try {
    if (!(await c.list()).some((f) => f.path === path)) return [];
    await c.mailboxOpen(path, { readOnly: true });
    return c.mailbox && c.mailbox.exists ? (await c.fetchAll('1:*', { source: true, flags: true, internalDate: true })).map((m) => ({ raw: m.source!.toString(), seen: m.flags!.has('\\Seen'), date: new Date(m.internalDate!).toISOString() })) : [];
  } finally { await c.logout(); }
}
const client = () => createCourierClient({ url: courier.url, token: TOKEN });
const deliver = (p: { id: string; address: string }, content: Readable, labelIds = ['INBOX', 'UNREAD']) => client().deliver(p.id, p.address, { content, labelIds }, AbortSignal.timeout(15_000));
const fails = (kind: string, code: string) => (e: unknown) => { const x = e as CourierError; assert.deepEqual([x.kind, x.code], [kind, code]); return true; };

test('new mail arrives in the inbox and under the label, unchanged', async () => {
  const p = await person(); const m = await p.addBox();
  await until('first check', async () => (await p.box()).checkedAt !== null);
  const c = await imapClient(m.username); await c.append('INBOX', mail('one')); await c.append('INBOX', mail('two', `${'long line '.repeat(300)}\r\n.\r\nafter a dot`), ['\\Seen']); c.close();
  await until('delivered', async () => (await p.box()).delivered === 2);
  const got = await inbox(p.address);
  assert.deepEqual(got.map((x) => x.raw), [mail('one').toString(), mail('two', `${'long line '.repeat(300)}\r\n.\r\nafter a dot`).toString()]);
  assert.deepEqual(got.map((x) => x.seen), [false, true]); assert.equal(got[0]!.date, '2026-12-21T02:00:00.000Z');
  assert.deepEqual((await inbox(p.address, 'School')).map((x) => x.raw), got.map((x) => x.raw));
  assert.equal((await db.admin.query('SELECT gmail_place FROM users WHERE id = $1', [p.id])).rows[0].gmail_place, 'none'); // none of the 100 used
});

test('a new app password is tried at once, before there is any mailbox', async () => {
  const good = await person(); const bad = await person({ password: 'wrongwrongwrongw' });
  await until('tried', async () => !!(await api.appPassword(good.id))?.checkedAt && !!(await api.appPassword(bad.id))?.checkedAt);
  assert.equal((await api.appPassword(good.id))!.error, null); assert.equal((await api.appPassword(bad.id))!.error, 'gmail_password_refused');
  await bad.addBox(); await until('the worker knows', async () => (await bad.state()).gmail_state === 'revoked');
  await bad.save(); await until('fixed', async () => (await bad.box()).checkedAt !== null); assert.equal((await bad.state()).gmail_state, 'connected');
});

test('nobody else can read an app password, and the courier can read nothing else', async () => {
  const p = await person();
  for (const [pool, who] of [[workerPool, 'worker'], [apiPool, 'api']] as const) await assert.rejects(pool.query('SELECT sealed FROM gmail_app_credentials'), /permission denied/, who);
  const monitor = createPool(db.monitorUrl, 1); await assert.rejects(monitor.query('SELECT * FROM gmail_app_credentials'), /permission denied/); await monitor.end();
  const { rows } = await db.admin.query(`SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p') AND relname <> 'gmail_app_credentials'`);
  assert.ok(rows.length > 10);
  for (const { relname } of rows) await assert.rejects(courier.pool.query(`SELECT * FROM "${relname}"`), /permission denied/, relname);
  for (const q of ['DELETE FROM gmail_app_credentials', `UPDATE gmail_app_credentials SET sealed = 'x'`]) await assert.rejects(courier.pool.query(q), /permission denied/, q);
  // The worker's key doesn't open it, even with the text in hand.
  const { sealed } = (await db.admin.query('SELECT sealed FROM gmail_app_credentials WHERE user_id = $1', [p.id])).rows[0];
  const { openSealed } = await import('@mailbridge/core/seal');
  await assert.rejects(openSealed(await unwrapperFrom(PRIVATE_KEY), { purpose: 'gmail-app-password', userId: p.id }, sealed));
});

test('a hacked api cannot send mail to another account', async () => {
  const p = await person(); await p.addBox(); await until('works', async () => (await p.box()).checkedAt !== null);
  const thief = `${randomUUID()}@gmail.example`;
  await p.save(undefined, thief); // a perfectly good app password, for the thief's own Gmail
  await until('stopped', async () => (await p.box()).error === 'gmail_account_mismatch');
  assert.deepEqual(await inbox(thief), []);
  // Someone else's locked app password, copied over.
  const other = await person();
  await db.admin.query('UPDATE gmail_app_credentials SET checked_at = now(), error = NULL, sealed = (SELECT sealed FROM gmail_app_credentials WHERE user_id = $2) WHERE user_id = $1', [p.id, other.id]);
  await assert.rejects(client().ready(p.id, other.address, AbortSignal.timeout(5000)), fails('service', 'gmail_account_mismatch'));
});

test('a mailbox without a locked-in address asks for its password first', async () => {
  const p = await person(); await p.addBox({}); // as saved before app passwords existed
  await until('asks', async () => (await p.box()).state === 'needs_password');
  assert.equal((await p.box()).error, 'gmail_address_missing'); assert.deepEqual(await inbox(p.address), []);
});

test('a cut-off message is never added', async () => {
  const p = await person();
  await assert.rejects(deliver(p, Readable.from((async function* () { yield mail('cut').subarray(0, 60); throw new Error('source died'); })())), fails('message', 'source_read_failed'));
  // A worker that dies in the middle, with and without a stated length.
  for (const headers of [{ 'content-length': '5000' }, { 'transfer-encoding': 'chunked' }]) {
    await new Promise<void>((done) => {
      const r = request(`${courier.url}/add`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'x-user': p.id, 'x-address': Buffer.from(p.address).toString('base64url'), ...headers } });
      r.on('error', () => {}).on('close', done); r.write(mail('cut')); setTimeout(() => r.destroy(), 100);
    });
  }
  await deliver(p, Readable.from([mail('whole')]));
  assert.deepEqual((await inbox(p.address)).map((x) => x.raw), [mail('whole').toString()]);
});

test('it answers only the worker, and only its two questions', async () => {
  const p = await person(); const headers = { authorization: `Bearer ${TOKEN}`, 'x-user': p.id, 'x-address': Buffer.from(p.address).toString('base64url') };
  const ask = async (path: string, h: Record<string, string> = headers, method = 'POST') => (await fetch(`${courier.url}${path}`, { method, headers: h, ...(method === 'POST' ? { body: mail('x') } : {}) })).status;
  assert.equal(await ask('/ready'), 200);
  assert.equal(await ask('/ready', { ...headers, authorization: 'Bearer nope' }), 401); assert.equal(await ask('/add', { 'x-user': p.id, 'x-address': headers['x-address'] }), 401);
  assert.equal(await ask('/read'), 404); assert.equal(await ask('/ready', headers, 'GET'), 400); assert.equal(await ask('/ready', { ...headers, 'x-user': 'x' }), 400);
  assert.deepEqual(await inbox(p.address), []);
});

test('disconnecting deletes the app password at once', async () => {
  const p = await person(); await deliver(p, Readable.from([mail('before')]));
  await api.disconnectGmail(p.id);
  assert.equal((await db.admin.query('SELECT count(*)::int AS n FROM gmail_app_credentials WHERE user_id = $1', [p.id])).rows[0].n, 0);
  await assert.rejects(deliver(p, Readable.from([mail('after')])), fails('service', 'no_credentials')); // although it was still logged in
  assert.equal((await inbox(p.address)).length, 1);
});

test('Google’s permission is never replaced by accident, and choosing it deletes the app password', async () => {
  const p = await person(); const user = (await p.state());
  assert.equal(await api.connectGmail(user, 'mb1.sealed'), true);
  assert.equal((await p.state()).gmail_method, 'oauth'); assert.equal(await api.appPassword(p.id), null);
  assert.equal(await p.save(), false); assert.equal((await p.state()).gmail_method, 'oauth');
});

test('one refusal by Google does not throw away a password that worked', async () => {
  const p = await person(); await deliver(p, Readable.from([mail(1)]));
  // A new session, because the open one would hide it.
  let refusals = 0; const no = async () => { refusals++; throw new CourierError('revoked', 'gmail_password_refused'); };
  await p.save(); await until('tried', async () => !!(await api.appPassword(p.id))?.checkedAt);
  trouble = async (next) => { void next.then((b) => b.close(), () => {}); return no(); };
  try {
    await assert.rejects(deliver(p, Readable.from([mail(2)])), fails('service', 'gmail_busy')); assert.equal((await api.appPassword(p.id))!.error, null);
    await until('believes it after three', async () => { await deliver(p, Readable.from([mail(2)])).catch(() => {}); return (await api.appPassword(p.id))!.error !== null; });
  } finally { trouble = undefined; }
  assert.equal(refusals, 3);
  await assert.rejects(deliver(p, Readable.from([mail(2)])), fails('revoked', 'gmail_password_refused')); assert.equal(refusals, 3); // no more logins with it
});

test('too large, and too much in one day', async () => {
  const small = await startCourier(db.courierUrl, { maxMessage: 100_000, maxDay: 150_000 });
  try {
    const p = await person(); const c = createCourierClient({ url: small.url, token: TOKEN });
    const send = (bytes: number) => c.deliver(p.id, p.address, { content: Readable.from([mail('big', 'x'.repeat(bytes))]), labelIds: ['INBOX', 'UNREAD'] }, AbortSignal.timeout(15_000));
    await assert.rejects(send(3_000_000), fails('message', 'message_too_large'));
    await send(90_000); await assert.rejects(send(90_000), fails('service', 'gmail_busy'));
    assert.equal((await inbox(p.address)).length, 1);
  } finally { await small.stop(); }
});

test('logs hold no personal data', () => { assert.ok(logs.length > 5); assert.ok(!/@|abcd|mb1\.|gmail\.example/.test(logs.join('\n'))); });
