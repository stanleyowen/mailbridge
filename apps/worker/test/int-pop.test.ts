/** POP: with the real mail server where possible, and a scripted one for what it can't be made to do. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, test } from 'node:test';
import tls from 'node:tls';
import { createPool, type Pool } from '@mailbridge/core/db';
import { createEngine } from '../src/engine.ts';
import type { SyncError } from '../src/errors.ts';
import { createGmail } from '../src/gmail.ts';
import { createSourceOpener } from '../src/source.ts';
import { createStore, type Lease, type Mailbox } from '../src/store.ts';
import { createWorker } from '../src/worker.ts';
import { addMailbox, createDb, dovecotSource, fakeGmail, imapClient, mail, PRIVATE_KEY, selfSigned, sha, snapshot, unwrapperFrom, until } from './helpers.ts';

const DAY = 86_400_000;
const { key, cert } = selfSigned();
let db: Awaited<ReturnType<typeof createDb>>; let g: Awaited<ReturnType<typeof fakeGmail>>; let pool: Pool;
let store: ReturnType<typeof createStore>; let engine: ReturnType<typeof createEngine>;
const W = '00000000-0000-4000-8000-000000000001';
before(async () => {
  db = await createDb(); g = await fakeGmail(); pool = createPool(db.workerUrl); store = createStore(pool);
  engine = createEngine({ store, hashKey: Buffer.alloc(32), deliveryTimeoutMs: 5000, gmail: createGmail({ clientId: 'c', clientSecret: 's', apiUrl: g.url, tokenUrl: `${g.url}/token` }) });
});
after(async () => { for (const close of servers) close(); await pool.end(); g.close(); await db.drop(); });

// --- a scripted server ---
interface Msg { id: string; raw: Buffer; size?: number }
const at = (name: string, received = new Date(), id = name): Msg =>
  ({ id, raw: Buffer.from(`Received: from a by b; ${received.toUTCString()}\r\nMessage-ID: <${name}>\r\nSubject: m${name}\r\n\r\n.dot\r\n..two\r\n.\r\nend\r\n`) });
const servers: (() => void)[] = []; // closed at the end, also after a failure, or the run would never finish
async function popServer() {
  const s = { box: [] as Msg[], capa: ['TOP', 'UIDL'], pass: '+OK', count: null as number | null, cut: '' as '' | 'UIDL' | 'RETR', noTop: false, broken: '', seen: [] as string[], port: 0 };
  const server = tls.createServer({ key, cert }, (c) => {
    c.on('error', () => {}); c.write('+OK hi\r\n'); let text = ''; const box = [...s.box]; // as it was at login
    const multi = (lines: string[]) => `+OK\r\n${lines.map((l) => `${l}\r\n`).join('')}.\r\n`;
    const stuffed = (b: string) => `+OK\r\n${b.replace(/^\./gm, '..')}.\r\n`;
    c.on('data', (d) => {
      text += d; let end;
      while ((end = text.indexOf('\r\n')) >= 0) {
        const [cmd = '', n] = text.slice(0, end).split(' '); text = text.slice(end + 2); s.seen.push(cmd);
        const m = box[Number(n) - 1]; const raw = m?.raw.toString('latin1') ?? '';
        if (cmd === s.cut) { c.write(cmd === 'UIDL' ? '+OK\r\n1 a\r\n' : `+OK\r\n${raw.slice(0, raw.length / 2)}`, () => c.destroy()); return; }
        const out = cmd === 'CAPA' ? multi(s.capa) : cmd === 'PASS' ? `${s.pass}\r\n` : cmd === 'STAT' ? `+OK ${s.count ?? box.length} 1\r\n`
          : cmd === 'UIDL' ? multi(box.map((x, i) => `${i + 1} ${x.id}`)) : cmd === 'LIST' ? multi(box.map((x, i) => `${i + 1} ${x.size ?? x.raw.length}`))
          : cmd === 'TOP' ? (s.noTop || m?.id === s.broken ? '-ERR\r\n' : stuffed(raw.slice(0, raw.indexOf('\r\n\r\n') + 4)))
          : cmd === 'RETR' ? (m?.id === s.broken ? '-ERR\r\n' : stuffed(raw)) : '+OK\r\n';
        c.write(out, 'latin1');
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  s.port = (server.address() as AddressInfo).port; servers.push(() => server.close());
  return s;
}
beforeEach(async () => { g.reply = () => ({ status: 200 }); g.imports.length = 0; await store.heartbeat(W); await store.claim(W, 4096); });

async function setup(o: { includeDays?: number } = {}) {
  const server = await popServer(); const { id } = await addMailbox(db.admin, { pop: true, ...o });
  const open = createSourceOpener({ testOverride: { address: '127.0.0.1', port: server.port, tls: { ca: cert, checkServerIdentity: () => undefined } } });
  const load = async () => (await store.reload(id)) as Mailbox;
  const m = await load();
  const lease: Lease = { workerId: W, shard: m.shard, fence: (await store.owned(W)).get(m.shard)! };
  /** One visit: log in, copy, log out. Gives the error code if it failed. */
  const visit = async (stop = new AbortController()): Promise<string | null> => {
    try {
      const src = await open({ host: 'x.example.com', port: 995, username: 'u', password: 'p' }, stop.signal);
      try { while ((await engine.check(await load(), lease, src, 'rt', stop.signal)).more); } finally { await src.close(); }
      return null;
    } catch (e) { return (e as SyncError).code ?? String(e); }
  };
  const q = async (sql: string) => (await db.admin.query(sql, [id])).rows;
  return { server, id, m, lease, load, visit, open, q, retryNow: () => q('UPDATE inflight SET next_try_at = now() WHERE mailbox_id = $1') };
}
const names = () => g.imports.map((i) => /Subject: m(\S+)/.exec(i.raw.toString())![1]);
const joinedBefore = (id: string, days: number) => db.admin.query('UPDATE mailboxes SET created_at = now() - make_interval(days => $2) WHERE id = $1', [id, days]);

test('with a real server: exact copies, everything unread, nothing changed, only new mail', async () => {
  const username = `pop-${Date.now()}`; const c = await imapClient(username);
  await c.append('INBOX', mail('old'));
  const workerPool = createPool(db.workerUrl); const s2 = createStore(workerPool);
  await store.leave(W);
  const worker = createWorker({ store: s2, gmail: { owner: async () => '', revoke: async () => {} }, engine: createEngine({ store: s2, hashKey: Buffer.alloc(32), gmail: createGmail({ clientId: 'c', clientSecret: 's', apiUrl: g.url, tokenUrl: `${g.url}/token` }) }),
    open: createSourceOpener(await dovecotSource()), unwrapper: await unwrapperFrom(PRIVATE_KEY), tickMs: 50, popPollSeconds: 0.5 });
  await worker.start();
  try {
    const m = await addMailbox(db.admin, { username, pop: true, label: 'Label_7' });
    const row = async () => (await db.admin.query('SELECT * FROM mailboxes WHERE id = $1', [m.id])).rows[0];
    await until('first visit', async () => (await row()).checked_at !== null);
    const odd = [mail('dots', '.\r\n..\r\n...\r\n.x\r\n\r\n.'), Buffer.from('Subject: 測試\r\nMessage-ID:\r\n <folded@example.com>\r\n\r\n內容\r\n'),
      Buffer.concat([Buffer.from('Subject: big5\r\nContent-Type: text/plain; charset=big5\r\n\r\n'), Buffer.from([0xb4, 0xfa, 0xb8, 0xd5, 0x0d, 0x0a])]),
      mail('big', randomBytes(12 * 1024 * 1024).toString('base64').replace(/(.{76})/g, '$1\r\n')), Buffer.from('Subject: empty\r\n\r\n')];
    for (const x of odd) await c.append('INBOX', x);
    const plain = async () => (await snapshot(username)).map((l) => l.split(' ').slice(0, 2).join(' '));
    const was = await plain();
    const got = () => g.imports.filter((i) => i.token === `rt-${m.user}`);
    await until('all copied', () => got().length >= odd.length, 40_000);
    await until('recorded', async () => (await row()).delivered === odd.length);
    assert.deepEqual(got().map((i) => sha(i.raw)), odd.map(sha));
    assert.ok(got().every((i) => i.labels.join() === 'INBOX,UNREAD,Label_7'));
    assert.deepEqual(await plain(), was);
    const bad = await addMailbox(db.admin, { pop: true, password: 'wrong' });
    await until('refused', async () => (await db.admin.query('SELECT last_error FROM mailboxes WHERE id = $1', [bad.id])).rows[0].last_error === 'login_refused');
    // Removing the account leaves no fingerprints behind.
    await db.admin.query('DELETE FROM users WHERE id = $1', [m.user]);
    for (const t of ['pop_messages', 'pop_state']) assert.equal((await db.admin.query(`SELECT count(*)::int n FROM ${t} WHERE mailbox_id = $1`, [m.id])).rows[0].n, 0);
  } finally { await worker.stop(); await workerPool.end(); await c.logout(); }
});

test('the last 7 days, by the date the server received them', async () => {
  const t = await setup({ includeDays: 7 });
  t.server.box = [at('ancient', new Date(Date.now() - 40 * DAY)), at('recent', new Date(Date.now() - 3 * DAY)), at('older', new Date(Date.now() - 9 * DAY)), at('today')];
  assert.equal(await t.visit(), null); assert.deepEqual(names(), ['recent', 'today']);
  t.server.box.push(at('late-with-an-old-date', new Date(Date.now() - 300 * DAY))); // new to us, so its date doesn't matter
  await t.visit(); assert.deepEqual(names(), ['recent', 'today', 'late-with-an-old-date']);
  assert.ok(!t.server.seen.includes('DELE'));
});

test('finds the last 7 days in a large mailbox without asking for every date', async () => {
  const t = await setup({ includeDays: 7 }); t.server.capa.push('PIPELINING');
  t.server.box = Array.from({ length: 3000 }, (_, i) => at(`n${i}`, new Date(Date.now() - (3000 - i) * 3_600_000)));
  assert.equal(await t.visit(), null);
  assert.equal(names().length, 168); assert.equal(names()[0], 'n2832');
  assert.ok(t.server.seen.filter((c) => c === 'TOP').length < 500);
});

test('nothing is lost or repeated when the connection is cut', async () => {
  const t = await setup(); t.server.box = [at('old')]; await t.visit();
  t.server.box.push(at('a'), at('b'));
  t.server.cut = 'UIDL'; assert.equal(await t.visit(), 'connection_lost');
  t.server.cut = 'RETR'; await t.visit(); assert.deepEqual(names(), []);
  t.server.cut = ''; await t.retryNow(); await t.visit();
  assert.deepEqual(names().sort(), ['a', 'b']); assert.deepEqual(await t.q('SELECT * FROM inflight WHERE mailbox_id = $1'), []);
});

test('a list that is shorter than the count is not believed', async () => {
  const t = await setup(); t.server.box = [at('old'), at('old2')]; await t.visit();
  const all = t.server.box; t.server.box = [all[0]!]; t.server.count = 2;
  assert.equal(await t.visit(), 'incomplete_answer');
  assert.deepEqual(await t.q('SELECT 1 FROM pop_messages WHERE mailbox_id = $1 AND gone_since IS NOT NULL'), []);
});

test('new IDs for every message copy only what is new', async () => {
  const t = await setup(); await joinedBefore(t.id, 100);
  t.server.box = [at('before', new Date(Date.now() - 200 * DAY)), at('kept', new Date(Date.now() - 50 * DAY))]; await t.visit();
  t.server.box.push(at('a'), at('b')); await t.visit(); assert.deepEqual(names(), ['a', 'b']);
  t.server.box = [...t.server.box, at('c')].map((m) => ({ ...m, id: `new-${m.id}` }));
  await t.visit(); await t.visit(); assert.deepEqual(names(), ['a', 'b', 'c']);
});

test('a mailbox that looks empty or partly empty for a while does not flood Gmail', async () => {
  const t = await setup(); await joinedBefore(t.id, 100);
  const all = Array.from({ length: 30 }, (_, i) => at(`o${i}`, new Date(Date.now() - (200 - i) * DAY)));
  t.server.box = [...all]; await t.visit(); t.server.box.push(at('a')); await t.visit();
  const full = t.server.box;
  for (const glitch of [[], full.slice(0, 3), [at('during')]]) { t.server.box = glitch; await t.visit(); t.server.box = full; await t.visit(); }
  assert.deepEqual(names(), ['a', 'during']);
});

test('an emptied mailbox still gets its new mail', async () => {
  const t = await setup(); await joinedBefore(t.id, 100); t.server.box = [at('old')]; await t.visit();
  t.server.box = []; await t.visit(); t.server.box = [at('a')]; await t.visit();
  t.server.box = [at('b')]; await t.visit(); t.server.box.push(at('c')); await t.visit();
  assert.deepEqual(names(), ['a', 'b', 'c']);
});

test('a different message under a used ID is still copied', async () => {
  const t = await setup(); t.server.box = [at('old', new Date(Date.now() - 3_600_000))]; await t.visit();
  t.server.box.push(at('a', new Date(), '7')); await t.visit(); t.server.box.pop(); await t.visit();
  t.server.box.push(at('b', new Date(), '7')); await t.visit();
  t.server.box.push(at('twin1', new Date(), 'same'), at('twin2', new Date(), 'same')); await t.visit();
  assert.deepEqual(names(), ['a', 'b', 'twin1', 'twin2']);
});

test('a crash halfway is made up for', async () => {
  const t = await setup(); t.server.box = [at('old')]; await t.visit(); t.server.box.push(at('a'), at('b'), at('c'));
  const stop = new AbortController(); let n = 0;
  g.reply = () => { if (++n === 2) { stop.abort(); return 'hang'; } return { status: 200 }; };
  await t.visit(stop); assert.deepEqual(names(), ['a']);
  g.reply = () => ({ status: 200 }); await t.retryNow(); await t.visit();
  assert.deepEqual(names().sort(), ['a', 'b', 'c']);
});

test('a damaged message does not hold up the others', async () => {
  const t = await setup(); t.server.box = [at('old')]; await t.visit();
  t.server.box.push(at('bad'), at('a')); t.server.broken = 'bad';
  for (let i = 0; i < 8; i++) { await t.visit(); await t.retryNow(); }
  assert.deepEqual(names(), ['a']);
  assert.deepEqual(await t.q('SELECT status, attempts, error FROM inflight WHERE mailbox_id = $1'), [{ status: 'failed', attempts: 5, error: 'source_read_failed' }]);
});

test('servers we must not or cannot use are refused with a clear code', async () => {
  const t = await setup(); t.server.box = [at('x')];
  t.server.pass = '-ERR [IN-USE] busy'; assert.equal(await t.visit(), 'mailbox_busy');
  t.server.pass = '-ERR bad password'; assert.equal(await t.visit(), 'login_refused'); t.server.pass = '+OK';
  t.server.count = 50_001; assert.equal(await t.visit(), 'mailbox_too_large'); t.server.count = null;
  t.server.noTop = true; assert.equal(await t.visit(), 'pop_not_supported'); t.server.noTop = false;
  t.server.capa = ['TOP', 'UIDL', 'EXPIRE 0']; assert.equal(await t.visit(), 'pop_deletes_mail');
  assert.ok(!t.server.seen.includes('RETR'));
  t.server.capa = ['EXPIRE NEVER', 'LOGIN-DELAY 300']; assert.equal(await t.visit(), null);
  const src = await t.open({ host: 'x.example.com', port: 995, username: 'u', password: 'p' }, new AbortController().signal);
  assert.equal(src.loginDelay, 300); await src.close();
});

test('changing the account forgets the numbers of the old one', async () => {
  const t = await setup(); t.server.box = [at('old')]; await store.bindSource(await t.load(), t.lease, Buffer.from('a')); await t.visit();
  await store.bindSource(await t.load(), t.lease, Buffer.from('b'));
  assert.deepEqual(await t.q('SELECT 1 FROM pop_messages WHERE mailbox_id = $1 UNION ALL SELECT 1 FROM pop_state WHERE mailbox_id = $1'), []);
  t.server.box = [at('other-old', new Date(Date.now() - 3 * DAY)), at('other-new')]; await t.visit();
  assert.deepEqual(names(), ['other-new']);
});

test('the api cannot read the fingerprints, and they are not the IDs', async () => {
  const t = await setup(); t.server.box = [at('x', new Date(), 'visible-id')]; await t.visit();
  const [r] = await t.q('SELECT pop_messages::text AS row, uidl_hash FROM pop_messages WHERE mailbox_id = $1');
  assert.equal(r.uidl_hash.length, 16); assert.ok(!r.row.includes('visible-id'));
  const api = createPool(db.apiUrl, 1);
  for (const x of ['pop_messages', 'pop_state']) await assert.rejects(api.query(`SELECT * FROM ${x}`), /permission denied/);
  await api.end();
});
