import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { after, before, beforeEach, test } from 'node:test';
import { createPool, type Pool } from '@mailbridge/core/db';
import { createEngine } from '../src/engine.ts';
import { SyncError } from '../src/errors.ts';
import { createGmail } from '../src/gmail.ts';
import type { MessageInfo, Source } from '../src/source.ts';
import { createStore, type Lease, type Mailbox } from '../src/store.ts';
import { addMailbox, createDb, fakeGmail, mail } from './helpers.ts';

/** An inbox in memory, to act out server behaviour that is hard to provoke for real. */
function fakeSource(validity: number, msgs: { info: MessageInfo; raw: Buffer; broken?: boolean }[]): Source {
  return {
    uidValidity: validity, canPush: false,
    uidNext: async () => Math.max(0, ...msgs.map((m) => m.info.uid)) + 1,
    list: async (a, b) => msgs.map((m) => m.info).filter((i) => i.uid >= a && i.uid <= b),
    firstSince: async (d) => msgs.map((m) => m.info).filter((i) => i.receivedAt.getTime() >= d.getTime() - 86_400_000)[0]?.uid ?? null,
    download: async (uid) => {
      const m = msgs.find((x) => x.info.uid === uid);
      if (!m) return null;
      return m.broken ? Readable.from((async function* () { yield m.raw.subarray(0, 10); throw new Error('cut'); })()) : Readable.from([m.raw]);
    },
    waitForMail: async () => {}, close: async () => {},
  };
}
const msg = (uid: number, name: string, over: Partial<MessageInfo> & { broken?: boolean } = {}) =>
  ({ raw: mail(name), broken: over.broken, info: { uid, size: 100, receivedAt: new Date(Date.now() + 1000 * name.length), messageId: `<${name}>`, seen: false, ...over } });

let db: Awaited<ReturnType<typeof createDb>>; let g: Awaited<ReturnType<typeof fakeGmail>>; let pool: Pool;
let store: ReturnType<typeof createStore>; let engine: ReturnType<typeof createEngine>;
const W = '00000000-0000-4000-8000-000000000001';
before(async () => {
  db = await createDb(); g = await fakeGmail(); pool = createPool(db.workerUrl); store = createStore(pool);
  engine = createEngine({ store, hashKey: Buffer.alloc(32), deliveryTimeoutMs: 400, gmail: createGmail({ clientId: 'c', clientSecret: 's', apiUrl: g.url, tokenUrl: `${g.url}/token` }) });
});
after(async () => { await pool.end(); g.close(); await db.drop(); });
beforeEach(async () => { g.reply = () => ({ status: 200 }); g.revoked = false; g.imports.length = 0; await store.heartbeat(W); await store.claim(W, 4096); });

async function setup() {
  const { id } = await addMailbox(db.admin);
  const load = async () => (await store.reload(id)) as Mailbox;
  const m = await load();
  const lease: Lease = { workerId: W, shard: m.shard, fence: (await store.owned(W)).get(m.shard)! };
  const check = async (s: Source, l = lease) => engine.check(await load(), l, s, 'rt', new AbortController().signal);
  const inflight = async () => (await db.admin.query('SELECT uid, status, attempts, error FROM inflight WHERE mailbox_id = $1 ORDER BY uid', [id])).rows;
  const retryNow = () => db.admin.query('UPDATE inflight SET next_try_at = now() WHERE mailbox_id = $1', [id]);
  return { id, m, lease, load, check, inflight, retryNow };
}
const names = () => g.imports.map((i) => /Subject: m(\S+)/.exec(i.raw.toString())![1]);

for (const [what, over, reply, code] of [
  ['Gmail refuses', {}, { status: 400 }, 'gmail_refused_message'],
  ['its server cuts off', { broken: true }, { status: 200 }, 'source_read_failed'],
  ['takes too long', {}, 'hang', 'delivery_timeout'],
] as const) {
  test(`a message that ${what} does not block the rest, and is given up after 5 tries`, async () => {
    const t = await setup(); await t.check(fakeSource(5, []));
    const src = fakeSource(5, [msg(1, 'a'), msg(2, 'bad', over), msg(3, 'c')]);
    g.reply = (raw) => (raw.includes('Subject: mbad') ? reply : { status: 200 });
    assert.equal((await t.check(src)).reopen, true);
    assert.equal((await t.check(src)).reopen, false);
    assert.deepEqual(names(), ['a', 'c']);
    for (let i = 0; i < 6; i++) { await t.retryNow(); await t.check(src); }
    assert.deepEqual(await t.inflight(), [{ uid: 2, status: 'failed', attempts: 5, error: code }]);
  });
}

test('a Gmail outage uses up no attempts and loses nothing', async () => {
  const t = await setup(); await t.check(fakeSource(5, []));
  const src = fakeSource(5, [msg(1, 'a'), msg(2, 'b')]);
  for (const r of [{ status: 503 }, { status: 429 }, { status: 403, reason: 'userRateLimitExceeded' }, 'drop', { status: 401 }, { status: 500 }, { status: 503 }] as const) {
    g.reply = () => r; await t.retryNow();
    await assert.rejects(t.check(src), (e: SyncError) => e.kind === 'service');
  }
  assert.equal((await t.inflight())[0].attempts, 1);
  g.reply = () => ({ status: 200 }); await t.retryNow(); await t.check(src);
  assert.deepEqual(names(), ['a', 'b']); assert.deepEqual(await t.inflight(), []);
});

test('revoked Gmail access stops the user\'s mailboxes', async () => {
  const t = await setup(); await t.check(fakeSource(5, []));
  g.revoked = true;
  const fresh = createEngine({ store, hashKey: Buffer.alloc(32), gmail: createGmail({ clientId: 'c', clientSecret: 's', apiUrl: g.url, tokenUrl: `${g.url}/token` }) });
  const e = await fresh.check(await t.load(), t.lease, fakeSource(5, [msg(1, 'a')]), 'rt2', new AbortController().signal).then(() => null, (x: SyncError) => x);
  assert.equal(e?.kind, 'revoked');
  await store.checkFailed(t.m, t.lease, e!, 1); assert.equal(await store.reload(t.id), null);
});

test('a renumbered inbox copies only what is new', async () => {
  const t = await setup(); await t.check(fakeSource(5, []));
  const a = msg(10, 'a'); const b = msg(11, 'b');
  await t.check(fakeSource(5, [a, b]));
  const old = msg(1, 'before-joining', { receivedAt: new Date(Date.now() - 3_600_000) });
  const again = [old, { ...a, info: { ...a.info, uid: 2 } }, { ...b, info: { ...b.info, uid: 3 } }, msg(4, 'new'),
    msg(5, 'slow-clock', { receivedAt: new Date(Date.now() - 60_000) })]; // arrived after joining, by a clock that is behind
  await t.check(fakeSource(6, again)); await t.check(fakeSource(6, again));
  assert.deepEqual(names(), ['a', 'b', 'new', 'slow-clock']);
});

test('reusing a Message-ID cannot hide a later message', async () => {
  const t = await setup(); await t.check(fakeSource(5, []));
  await t.check(fakeSource(5, [msg(1, 'x'), msg(2, 'x2', { messageId: '<x>', size: 200 })]));
  assert.deepEqual(names(), ['x', 'x2']);
});

test('a worker that lost its lease cannot start deliveries or move the position', async () => {
  const t = await setup(); await t.check(fakeSource(5, []));
  await store.release(W, [t.m.shard]); await store.claim(W, 1);
  await assert.rejects(t.check(fakeSource(5, [msg(1, 'a')])), (e: SyncError) => e.kind === 'lease');
  assert.deepEqual(names(), []); assert.equal((await t.load()).last_uid, 0);
});

test('a message deleted at the source while waiting is dropped quietly', async () => {
  const t = await setup(); await t.check(fakeSource(5, []));
  g.reply = () => ({ status: 503 }); await assert.rejects(t.check(fakeSource(5, [msg(1, 'a')])));
  g.reply = () => ({ status: 200 }); await t.retryNow(); await t.check(fakeSource(5, []));
  assert.deepEqual(await t.inflight(), []);
});
