/** Several worker processes that are killed, frozen and added during delivery. */
import assert from 'node:assert/strict';
import { fork, type ChildProcess } from 'node:child_process';
import { after, before, test } from 'node:test';
import { addMailbox, createDb, fakeGmail, imapClient, mail, PRIVATE_KEY, snapshot, until } from './helpers.ts';

const MAILBOXES = 25; const EACH = 40;
let db: Awaited<ReturnType<typeof createDb>>; let g: Awaited<ReturnType<typeof fakeGmail>>;
const children: ChildProcess[] = [];
async function startWorker() {
  const c = fork(new URL('./child.ts', import.meta.url), { execArgv: ['--experimental-strip-types', '--no-warnings'], env: { PATH: process.env.PATH, DB: db.workerUrl, GMAIL: g.url, KEY: PRIVATE_KEY } });
  c.on('exit', (code, sig) => console.log(`# worker exited ${code} ${sig}`));
  children.push(c); await new Promise<void>((ok, fail) => { c.once('message', () => ok()); c.once('exit', (code) => fail(new Error(`worker did not start: ${code}`))); }); return c;
}
before(async () => { db = await createDb(); g = await fakeGmail(); });
after(async () => { for (const c of children) { c.kill('SIGCONT'); c.kill('SIGKILL'); } g.close(); await db.drop(); });

test('nothing is lost while workers die, freeze and join', { timeout: 100_000 }, async () => {
  const boxes = await Promise.all(Array.from({ length: MAILBOXES }, async (_, b) => {
    const m = await addMailbox(db.admin, { includeDays: 1 }); const c = await imapClient(m.username);
    for (let i = 0; i < EACH; i++) await c.append('INBOX', mail(`${b}-${i}`));
    await c.logout(); return m;
  }));
  const sourceBefore = await snapshot(boxes[0]!.username);
  g.delayMs = 40;
  const [w1, w2] = [await startWorker(), await startWorker()]; await startWorker();
  const total = MAILBOXES * EACH; const count = () => new Set(g.imports.map((i) => i.raw.toString())).size;
  await until('some', () => count() > total * 0.15, 40_000); w1.kill('SIGKILL');
  await until('more', () => count() > total * 0.3, 40_000); w2.kill('SIGSTOP');
  await until('more', () => count() > total * 0.45, 40_000); const w4 = await startWorker();
  await until('more', () => count() > total * 0.6, 40_000); w2.kill('SIGCONT');
  await until('more', () => count() > total * 0.75, 40_000); w4.kill('SIGTERM');
  await until('everything', () => count() === total, 25_000).catch(async (e) => {
    const q = async (sql: string) => console.log('#', JSON.stringify((await db.admin.query(sql)).rows));
    console.log('# delivered', count(), 'of', total);
    await q('SELECT status, attempts, error, count(*)::int, min(next_try_at - now())::text w FROM inflight GROUP BY 1,2,3');
    await q(`SELECT m.last_error, m.failures, m.last_uid, m.delivered, (m.next_check_at - now())::text due, m.shard, (w.expires_at > now()) live, left(w.id::text, 4) w FROM mailboxes m JOIN shards s ON s.id = m.shard LEFT JOIN workers w ON w.id = s.owner WHERE m.delivered < ${EACH} ORDER BY 1 LIMIT 12`);
    await q(`SELECT left(w.id::text, 4) w, (expires_at - now())::text e, count(s.id)::int FROM workers w LEFT JOIN shards s ON s.owner = w.id GROUP BY 1, 2`);
    await q(`SELECT state, wait_event, left(query, 90) q, (now() - xact_start)::text age FROM pg_stat_activity WHERE datname = current_database() AND xact_start IS NOT NULL AND pid <> pg_backend_pid()`);
    throw e;
  });
  await until('no leftovers', async () => (await db.admin.query('SELECT count(*)::int n FROM inflight')).rows[0].n === 0, 20_000);
  const dup = g.imports.length - total;
  console.log(`# ${total} messages, ${dup} duplicates after 1 kill, 1 freeze, 1 shutdown`);
  // At most one delivery per mailbox was in flight on the killed and frozen workers.
  assert.ok(dup <= MAILBOXES * 2, `${dup} duplicates`);
  assert.deepEqual(await snapshot(boxes[0]!.username), sourceBefore);
  const owners = await db.admin.query(`SELECT count(*)::int n, count(DISTINCT owner)::int w FROM shards s JOIN workers w ON w.id = s.owner AND w.expires_at > now()`);
  assert.deepEqual(owners.rows[0], { n: 4096, w: 2 });
});

test('replacing every worker one by one causes no duplicates', { timeout: 60_000 }, async () => {
  for (const c of children) { c.kill('SIGCONT'); c.kill('SIGKILL'); }
  g.imports.length = 0; g.delayMs = 60;
  const boxes = await Promise.all(Array.from({ length: 12 }, async (_, b) => {
    const m = await addMailbox(db.admin, { includeDays: 1 }); const c = await imapClient(m.username);
    for (let i = 0; i < 40; i++) await c.append('INBOX', mail(`r${b}-${i}`));
    await c.logout(); return m;
  }));
  const total = boxes.length * 40;
  let [a, b] = [await startWorker(), await startWorker()];
  for (const share of [0.2, 0.4, 0.6]) {
    await until(`share ${share}`, () => g.imports.length > total * share, 30_000);
    const next = await startWorker(); a.kill('SIGTERM'); await new Promise((r) => a.once('exit', r)); [a, b] = [b, next];
  }
  await until('all', () => new Set(g.imports.map((i) => i.raw.toString())).size === total, 30_000);
  assert.equal(g.imports.length, total);
});
