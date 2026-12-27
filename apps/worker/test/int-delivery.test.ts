import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import { createPool, type Pool } from '@mailbridge/core/db';
import { createEngine } from '../src/engine.ts';
import { createGmail } from '../src/gmail.ts';
import { createSourceOpener } from '../src/source.ts';
import { createStore } from '../src/store.ts';
import { createWorker } from '../src/worker.ts';
import { addMailbox, createDb, dovecotSource, fakeGmail, imapClient, mail, PRIVATE_KEY, sha, snapshot, unwrapperFrom, until } from './helpers.ts';

let db: Awaited<ReturnType<typeof createDb>>; let gmail: Awaited<ReturnType<typeof fakeGmail>>; let pool: Pool; let worker: ReturnType<typeof createWorker>;
const logs: string[] = [];
before(async () => {
  db = await createDb(); gmail = await fakeGmail(); pool = createPool(db.workerUrl);
  const store = createStore(pool);
  worker = createWorker({
    gmail: { owner: async () => '', revoke: async () => {} }, store, engine: createEngine({ store, hashKey: Buffer.alloc(32), gmail: createGmail({ clientId: 'c', clientSecret: 's', apiUrl: gmail.url, tokenUrl: `${gmail.url}/token` }) }),
    open: createSourceOpener(await dovecotSource()), unwrapper: await unwrapperFrom(PRIVATE_KEY), tickMs: 50, log: (e, f) => logs.push(`${e} ${JSON.stringify(f)}`),
  });
  await worker.start();
});
after(async () => { await worker.stop(); await pool.end(); gmail.close(); await db.drop(); });
const row = async (id: string) => (await db.admin.query('SELECT * FROM mailboxes WHERE id = $1', [id])).rows[0];
const got = (user: string) => gmail.imports.filter((i) => i.token === `rt-${user}`);

test('copies every kind of message byte for byte and leaves the source alone', async () => {
  const username = `kinds-${Date.now()}`;
  const c = await imapClient(username);
  const odd = [
    mail(1), mail('no-id').subarray(0).toString().replace(/Message-ID.*\r\n/, ''),
    Buffer.concat([Buffer.from('From: x\r\nSubject: =?big5?B?tPq41Q==?=\r\nContent-Type: text/plain; charset=big5\r\n\r\n'), Buffer.from([0xb4, 0xfa, 0xb8, 0xd5, 0x0d, 0x0a])]),
    Buffer.from('Subject: 測試 raw utf8 header\r\nMessage-ID:\r\n <folded@example.com>\r\n\r\n內容 --boundary\r\n--mb-x--\r\n.\r\n'),
    mail('big', randomBytes(18 * 1024 * 1024).toString('base64').replace(/(.{76})/g, '$1\r\n')), Buffer.from('Subject: empty\r\n\r\n'),
  ].map((m) => Buffer.from(m));
  for (const [i, m] of odd.entries()) await c.append('INBOX', m, i === 0 ? ['\\Seen', '\\Flagged'] : []);
  const before = await snapshot(username);
  const m = await addMailbox(db.admin, { username, includeDays: 7, label: 'Label_7' });
  await until('all copied', () => got(m.user).length === odd.length, 40_000);
  assert.deepEqual(got(m.user).map((i) => sha(i.raw)), odd.map(sha));
  assert.deepEqual(got(m.user)[0]!.labels, ['INBOX', 'Label_7']);
  assert.deepEqual(got(m.user)[1]!.labels, ['INBOX', 'UNREAD', 'Label_7']);
  assert.deepEqual(await snapshot(username), before);
  // New mail on the open connection arrives by push, well before the 60 s check.
  await until('idle', async () => (await row(m.id)).delivered === odd.length);
  await new Promise((r) => setTimeout(r, 500));
  const t = Date.now(); await c.append('INBOX', mail('pushed')); await until('push', () => got(m.user).length === odd.length + 1, 10_000);
  console.log(`# push delivery took ${Date.now() - t} ms`);
  await c.logout();
});

test('a dropped connection is never mistaken for a deleted message', async () => {
  const open = createSourceOpener(await dovecotSource());
  const username = `cut-${Date.now()}`;
  const c = await imapClient(username);
  await c.append('INBOX', mail(1)); await c.append('INBOX', mail('big', 'x'.repeat(3_000_000))); await c.append('INBOX', mail(3));
  const secret = { host: 'imap.mailbridge-tests.com', port: 993 as const, username, password: 'dev' };
  const read = async (s: NodeJS.ReadableStream) => { let n = 0; for await (const b of s) n += b.length; return n; };

  const src = await open(secret, new AbortController().signal);
  await c.mailboxOpen('INBOX'); await c.messageDelete('1', { uid: true }); await c.logout();
  assert.equal(await src.download(1), null); // really gone
  assert.ok(await read((await src.download(2))!) > 3_000_000); await src.close();

  const stop = new AbortController(); const cut = await open(secret, stop.signal);
  const half = (await cut.download(2))!; let seen = 0;
  await assert.rejects(async () => { for await (const b of half) { seen += b.length; if (seen > 200_000) stop.abort(); } });
  assert.ok(seen < 3_000_000);
  for (const f of [() => cut.download(3), () => cut.list(1, 9), () => cut.firstSince(new Date(0)), () => cut.uidNext()]) await assert.rejects(f, { name: 'Error', kind: 'service' });
});

test('starts from now by default', async () => {
  const username = `now-${Date.now()}`;
  const c = await imapClient(username);
  for (const n of ['old1', 'old2']) await c.append('INBOX', mail(n));
  const m = await addMailbox(db.admin, { username });
  await until('first check', async () => (await row(m.id)).uidvalidity !== null);
  await c.append('INBOX', mail('new'));
  await until('new', () => got(m.user).length === 1); await c.logout();
  assert.match(got(m.user)[0]!.raw.toString(), /Subject: mnew/);
});

test('a wrong password stops after three tries', async () => {
  const m = await addMailbox(db.admin, { password: 'wrong-secret-pw' });
  for (let i = 1; i <= 3; i++) {
    await until(`try ${i}`, async () => (await row(m.id)).auth_failures === i);
    await db.admin.query('UPDATE mailboxes SET next_check_at = now() WHERE id = $1', [m.id]);
  }
  const r = await row(m.id); assert.equal(r.state, 'needs_password'); assert.equal(r.last_error, 'login_refused');
  await new Promise((x) => setTimeout(x, 800)); assert.equal((await row(m.id)).auth_failures, 3);
});

test('removing a mailbox leaves nothing behind', async () => {
  const m = await addMailbox(db.admin, { includeDays: 1 });
  const c = await imapClient(m.username); await c.append('INBOX', mail('gone')); await c.logout();
  await db.admin.query('UPDATE mailboxes SET next_check_at = now() WHERE id = $1', [m.id]);
  await until('copied', () => got(m.user).length === 1 );
  await until('recorded', async () => (await row(m.id)).delivered === 1);
  await db.admin.query('DELETE FROM users WHERE id = $1', [m.user]);
  for (const t of ['mailboxes', 'mailbox_credentials', 'inflight', 'delivered']) {
    const col = t === 'mailboxes' ? 'id' : 'mailbox_id';
    assert.equal((await db.admin.query(`SELECT count(*)::int n FROM ${t} WHERE ${col} = $1`, [m.id])).rows[0].n, 0, t);
  }
});

test('no secret or mail content in the database or logs', async () => {
  let dump = logs.join('\n');
  for (const { tablename } of (await db.admin.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`)).rows) {
    dump += (await db.admin.query(`SELECT coalesce(string_agg(t::text, E'\n'), '') AS d FROM "${tablename}" t`)).rows[0].d;
  }
  assert.ok(dump.includes('login_refused'));
  for (const s of ['wrong-secret-pw', 'imap.mailbridge-tests.com', 'rt-', '@example.com>', 'mpushed', 'folded']) assert.ok(!dump.includes(s), s);
});

test('the api login can store locked secrets but not read them', async () => {
  const api = createPool(db.apiUrl, 1);
  const m = await addMailbox(db.admin);
  for (const q of ['SELECT sealed FROM mailbox_credentials', 'SELECT * FROM gmail_credentials', 'UPDATE shards SET owner = NULL', 'SELECT * FROM delivered', 'DELETE FROM inflight'])
    await assert.rejects(api.query(q), /permission denied/, q);
  await api.query('INSERT INTO mailbox_credentials VALUES ($1, $2) ON CONFLICT (mailbox_id) DO UPDATE SET sealed = $2', [m.id, 'x']);
  await assert.rejects(pool.query(`UPDATE mailbox_credentials SET sealed = 'x'`), /permission denied/);
  await api.end();
});
