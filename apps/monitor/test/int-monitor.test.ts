import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { createPool, type Pool } from '@mailbridge/core/db';
import { addMailbox, createDb } from '../../worker/test/helpers.ts';
import { createMonitor, discord } from '../src/monitor.ts';

let db: Awaited<ReturnType<typeof createDb>>; let pool: Pool; let sent: string[]; let broken = false;
const make = (backups = false) => createMonitor({ pool, site: 'https://s.example', accounts: ['Me@Gmail.example'], gmailDays: 7, backups, send: async (t) => { if (broken) throw new Error('x'); sent.push(t); } });
const sql = (q: string, v: unknown[] = []) => db.admin.query(q, v);

before(async () => { db = await createDb(); pool = createPool(db.monitorUrl, 2); });
after(async () => { await pool?.end(); await db?.drop(); });
beforeEach(async () => { sent = []; broken = false; await sql('DELETE FROM users'); await sql('DELETE FROM alerts'); await sql('DELETE FROM workers'); await sql(`INSERT INTO workers VALUES (gen_random_uuid(), now() + interval '1 hour')`); });
async function mine(label = 'NTUST') { const m = await addMailbox(db.admin); await sql(`UPDATE users SET email = 'me@gmail.example' WHERE id = $1`, [m.user]); await sql('UPDATE mailboxes SET label_name = $2, checked_at = now() WHERE id = $1', [m.id, label]); return m; }

test('says a thing once, and again only after it was fixed', async () => {
  const m = await mine(); const mon = make();
  await mon.check(); assert.deepEqual(sent, []);
  await sql(`UPDATE mailboxes SET state = 'needs_password'`);
  await mon.check(); await mon.check(); await make().check(); // a restart doesn't repeat it either
  assert.equal(sent.length, 1); assert.match(sent[0]!, /“NTUST” mailbox no longer accepts its password/);
  await sql(`UPDATE mailboxes SET state = 'active'`); await mon.check();
  await sql(`UPDATE users SET gmail_state = 'revoked' WHERE id = $1`, [m.user]); await mon.check();
  assert.match(sent[1]!, /Gmail needs reconnecting/); assert.equal(sent.length, 2);
});
test('warns a day before the Gmail permission ends, once per connection', async () => {
  const m = await mine(); const mon = make(); const age = (d: number) => sql('UPDATE gmail_credentials SET updated_at = now() - make_interval(hours => $2) WHERE user_id = $1', [m.user, Math.round(d * 24)]);
  await age(5.9); await mon.check(); assert.equal(sent.length, 0);
  await age(6.1); await mon.check(); await mon.check(); assert.equal(sent.length, 1); assert.match(sent[0]!, /within a day/);
  await age(0); await mon.check(); assert.equal(sent.length, 1);
});
test('stuck mailbox, failed messages, and recovery', async () => {
  const m = await mine(); const mon = make();
  await sql(`UPDATE mailboxes SET checked_at = now() - interval '31 minutes'`); await sql(`INSERT INTO inflight VALUES ($1, 1, 1, '\\x00', 'failed', 5, now())`, [m.id]);
  await mon.check(); assert.equal(sent.length, 2);
  await sql('UPDATE mailboxes SET checked_at = now()'); await mon.check(); assert.match(sent[2]!, /checked again/);
});
test('no worker counts only after 3 minutes; missing backups after an hour', async () => {
  await sql('DELETE FROM workers'); const mon = make(true); await mon.check(); assert.equal(sent.length, 0);
  await sql(`UPDATE alerts SET since = now() - interval '61 minutes'`); await mon.check(); assert.equal(sent.length, 2);
  await sql('INSERT INTO backups (bytes) VALUES (1)'); await mon.check(); assert.match(sent[2]!, /Backups are working/);
});
test('a message that could not be sent is tried again', async () => {
  await mine(); await sql(`UPDATE mailboxes SET state = 'needs_password'`); const mon = make(); broken = true; assert.equal(await mon.check(), false);
  broken = false; assert.equal(await mon.check(), true); assert.equal(sent.length, 1);
});
test('other people’s problems are never sent, and secrets can’t be read', async () => {
  await addMailbox(db.admin, { label: 'x' }); await sql(`UPDATE mailboxes SET state = 'needs_password'`); await sql(`UPDATE users SET gmail_state = 'revoked'`);
  await make().check(); assert.deepEqual(sent, []);
  for (const q of ['SELECT sealed FROM mailbox_credentials', 'SELECT sealed FROM gmail_credentials', 'SELECT name FROM mailboxes', 'SELECT google_sub FROM users', 'SELECT * FROM sessions', 'DELETE FROM users']) await assert.rejects(pool.query(q), /permission denied/, q);
  assert.throws(() => discord('https://evil.example/x')); assert.throws(() => discord('http://discord.com/x'));
});
