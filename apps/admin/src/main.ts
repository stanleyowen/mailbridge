/**
 * The only part that logs in as the database owner. Updates the schema and the
 * four limited logins, says it is ready, then holds nothing open.
 */
import { writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { log, quietCrashes, secret, setting } from '@mailbridge/core/config';
import { createPool, migrate } from '@mailbridge/core/db';

quietCrashes();
const pool = createPool(secret('DATABASE_URL'), 1);
for (let tries = 1; ; tries++) {
  try { await pool.query('SELECT 1'); break; } catch (e) { if (tries >= 30) throw e; await sleep(1000); }
}
const applied = await migrate(pool);
for (const name of applied) log('migrated', { name });
for (const role of ['mailbridge_api', 'mailbridge_worker', 'mailbridge_monitor', 'mailbridge_courier']) {
  // ALTER ROLE takes no parameters, so let the server do the quoting.
  const { rows } = await pool.query(`SELECT format('ALTER ROLE %I LOGIN PASSWORD %L', $1::text, $2::text) AS sql`, [role, secret(`${role.toUpperCase()}_PASSWORD`)]);
  await pool.query(rows[0].sql);
}
// App passwords are left out of backups. After a restore, tell their owners to enter them again.
await pool.query(`UPDATE users u SET gmail_state = 'revoked' WHERE gmail_method = 'app_password' AND gmail_state = 'connected' AND NOT EXISTS (SELECT FROM gmail_app_credentials a WHERE a.user_id = u.id)`);
await pool.end();
log('database_ready', { migrations: applied.length });
writeFileSync(setting('READY_FILE', '/tmp/ready'), '');
// Stay up: the server's auto-deploy treats a finished container as a failed one.
const idle = setInterval(() => {}, 2 ** 30);
for (const s of ['SIGTERM', 'SIGINT'] as const) process.once(s, () => clearInterval(idle));
