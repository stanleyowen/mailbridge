/**
 * Tells the operator on Discord when something needs attention. Details only
 * about the operator's own account; other people's problems are never sent.
 */
import type { Pool } from '@mailbridge/core/db';

export interface MonitorOptions {
  pool: Pool; send: (text: string) => Promise<void>;
  /** The operator's own Google addresses. */
  accounts: string[]; site: string;
  /** How long Google keeps a permission. 7 while the project is in Testing, 0 for no limit. */
  gmailDays: number;
  backups: boolean;
}
/** after: minutes it must last before it is worth a message. fixed: sent when it is over. */
interface Problem { key: string; text: string; after?: number; fixed?: string }

const CHECKS = `
  SELECT 'gmail' AS kind, u.id::text AS id, NULL AS label, 0 AS n FROM users u WHERE lower(u.email) = ANY($1) AND u.gmail_state = 'revoked'
  UNION ALL SELECT 'expiring', u.id || ':' || extract(epoch FROM g.updated_at)::bigint, NULL, 0 FROM users u JOIN gmail_credentials g ON g.user_id = u.id
    WHERE lower(u.email) = ANY($1) AND u.gmail_state = 'connected' AND $2 > 0 AND g.updated_at < now() - make_interval(days => $2 - 1)
  UNION ALL SELECT 'password', m.id::text, m.label_name, 0 FROM mailboxes m JOIN users u ON u.id = m.user_id WHERE lower(u.email) = ANY($1) AND m.state = 'needs_password'
  UNION ALL SELECT 'stuck', m.id::text, m.label_name, 0 FROM mailboxes m JOIN users u ON u.id = m.user_id
    WHERE lower(u.email) = ANY($1) AND m.state = 'active' AND u.gmail_state = 'connected' AND coalesce(m.checked_at, m.created_at) < now() - interval '30 minutes'
  UNION ALL SELECT 'failed', m.id || ':' || count(*), m.label_name, count(*)::int FROM inflight i JOIN mailboxes m ON m.id = i.mailbox_id JOIN users u ON u.id = m.user_id
    WHERE lower(u.email) = ANY($1) AND i.status = 'failed' GROUP BY m.id, m.label_name
  UNION ALL SELECT 'workers', '', NULL, 0 WHERE NOT EXISTS (SELECT FROM workers WHERE expires_at > now())
  UNION ALL SELECT 'behind', '', NULL, late::int FROM (SELECT count(*) AS total, count(*) FILTER (WHERE next_check_at < now() - interval '15 minutes') AS late
    FROM mailboxes m JOIN users u ON u.id = m.user_id WHERE m.state = 'active' AND u.gmail_state = 'connected') t WHERE late >= 3 AND late * 5 >= total
  UNION ALL SELECT 'backup', '', NULL, 0 WHERE $3 AND NOT EXISTS (SELECT FROM backups WHERE finished_at > now() - interval '26 hours')`;

export function createMonitor(o: MonitorOptions) {
  const describe = (r: { kind: string; id: string; label: string | null; n: number }): Problem => {
    const key = `${r.kind}:${r.id}`; const box = r.label ? `Your “${r.label}” mailbox` : 'One of your mailboxes';
    switch (r.kind) {
      case 'gmail': return { key, text: `Gmail needs reconnecting. New mail is waiting and will catch up afterwards. ${o.site}` };
      case 'expiring': return { key, text: `Your Gmail connection ends within a day. Reconnect it now to avoid a gap: ${o.site}` };
      case 'password': return { key, text: `${box} no longer accepts its password. Enter it again: ${o.site}` };
      case 'stuck': return { key, text: `${box} hasn’t been checked for over 30 minutes. It keeps trying.`, fixed: `${box} is being checked again.` };
      case 'failed': return { key, text: `${box} has ${r.n} message(s) that could not be copied after 5 tries. They are still in the original mailbox.` };
      case 'workers': return { key, text: 'No worker is running, so no mail is being delivered.', after: 3, fixed: 'Mail is being delivered again.' };
      case 'behind': return { key, text: `${r.n} mailboxes are more than 15 minutes behind.`, after: 5, fixed: 'All mailboxes have caught up.' };
      default: return { key, text: 'There has been no good database backup for over 26 hours.', after: 60, fixed: 'Backups are working again.' };
    }
  };
  let failures = 0; let told = false;

  async function round() {
    const { rows } = await o.pool.query(CHECKS, [o.accounts.map((a) => a.toLowerCase()), o.gmailDays, o.backups]);
    const now = rows.map(describe);
    if (now.length) await o.pool.query('INSERT INTO alerts (key) SELECT unnest($1::text[]) ON CONFLICT DO NOTHING', [now.map((p) => p.key)]);
    const known = (await o.pool.query('SELECT key, sent_at IS NOT NULL AS sent, extract(epoch FROM now() - since) / 60 AS minutes FROM alerts')).rows as { key: string; sent: boolean; minutes: number }[];
    for (const a of known) {
      const p = now.find((x) => x.key === a.key);
      if (p && !a.sent && Number(a.minutes) >= (p.after ?? 0)) { await o.send(`⚠️ ${p.text}`); await o.pool.query('UPDATE alerts SET sent_at = now() WHERE key = $1', [a.key]); }
      if (!p) {
        const [kind, ...id] = a.key.split(':');
        const { fixed } = describe({ kind: kind!, id: id.join(':'), label: null, n: 0 });
        if (a.sent && fixed) await o.send(`✅ ${fixed}`);
        await o.pool.query('DELETE FROM alerts WHERE key = $1', [a.key]);
      }
    }
  }

  return {
    /** Never throws. A message that can't be sent is tried again next time. */
    async check(): Promise<boolean> {
      try {
        await round(); failures = 0;
        if (told) { await o.send('✅ The database can be reached again.'); told = false; }
        return true;
      } catch {
        if (++failures >= 5 && !told) { try { await o.send('⚠️ Mailbridge’s checks have been failing for 5 minutes. The database may be down.'); told = true; } catch { /* next time */ } }
        return false;
      }
    },
  };
}

export function discord(webhook: string, http: typeof fetch = fetch): (text: string) => Promise<void> {
  const url = new URL(webhook);
  if (url.protocol !== 'https:' || !/(^|\.)discord(app)?\.com$/.test(url.hostname)) throw new Error('not a Discord webhook');
  return async (text) => {
    const res = await http(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000), headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'Mailbridge', content: text.slice(0, 1900), allowed_mentions: { parse: [] } }) });
    await res.body?.cancel();
    if (!res.ok) throw new Error('Discord refused the message');
  };
}
