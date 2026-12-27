import { readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { log, quietCrashes, secret, setting } from '@mailbridge/core/config';
import { createPool } from '@mailbridge/core/db';
import { createMonitor, discord } from './monitor.ts';

quietCrashes();
const pool = createPool(secret('DATABASE_URL'), 2);
// An empty file means: no Discord, alerts only appear in the log.
const webhook = readFileSync(setting('DISCORD_URL_FILE'), 'utf8').trim() ? secret('DISCORD_URL') : '';
const send = webhook ? discord(webhook) : async (text: string) => log('alert', { text });
const monitor = createMonitor({
  pool, send, site: setting('ORIGIN'), gmailDays: Number(setting('GMAIL_ACCESS_DAYS', '7')), backups: true,
  accounts: (process.env.ALERT_ACCOUNTS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
});
const stop = new AbortController();
for (const s of ['SIGTERM', 'SIGINT'] as const) process.once(s, () => stop.abort());
log('monitor_started', { discord: webhook ? 1 : 0 });
while (!stop.signal.aborted) {
  if (!await monitor.check()) log('check_failed');
  writeFileSync('/tmp/alive', '');
  await sleep(60_000, undefined, { signal: stop.signal }).catch(() => {});
}
await pool.end();
