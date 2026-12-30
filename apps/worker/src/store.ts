import { transaction, type Client, type Pool } from '@mailbridge/core/db';
import { SyncError } from './errors.ts';
import type { Numbering } from './source.ts';

export const SHARDS = 4096;
export const MAX_ATTEMPTS = 5;
const MAX_LOGIN_FAILURES = 3;
/** Wait after each failed attempt: about 2.5 hours in total before giving up. */
const RETRY_SECONDS = [60, 300, 1800, 7200];

export interface StoreOptions {
  leaseSeconds?: number;
  /** Must be longer than a delivery may take, so a live delivery is never retried. */
  sendingSeconds?: number;
  /** Tests only: divides the waits between attempts. */
  retrySpeedup?: number;
}

export interface Lease { workerId: string; shard: number; fence: number }
export interface Mailbox {
  id: string; user_id: string; shard: number; label_id: string | null; label_name: string | null; source_key: Buffer | null; secret_version: number; include_days: number;
  uidvalidity: number | null; last_uid: number; created_at: Date; failures: number;
}
export interface Retry { uid: number; message_key: Buffer; attempts: number }

const COLUMNS = 'm.id, m.user_id, m.shard, m.label_id, m.label_name, m.source_key, m.secret_version, m.include_days, m.uidvalidity, m.last_uid, m.created_at, m.failures';
const RUNNABLE = `m.state = 'active' AND u.gmail_state = 'connected'`;

export type Store = ReturnType<typeof createStore>;
export function createStore(pool: Pool, { leaseSeconds = 30, sendingSeconds = 180, retrySpeedup = 1 }: StoreOptions = {}) {
  /** Locks the shard row so ownership can't change until this transaction ends. */
  async function requireLease(c: Client, l: Lease) {
    const r = await c.query(`SELECT 1 FROM shards s JOIN workers w ON w.id = s.owner
      WHERE s.id = $1 AND s.owner = $2 AND s.fence = $3 AND w.expires_at > now() FOR SHARE OF s`, [l.shard, l.workerId, l.fence]);
    if (!r.rowCount) throw new SyncError('lease', 'lease_lost');
  }
  const fenced = <T>(l: Lease, fn: (c: Client) => Promise<T>) => transaction(pool, async (c) => { await requireLease(c, l); return fn(c); });

  return {
    leaseSeconds,
    // --- leases ---
    async heartbeat(workerId: string): Promise<void> {
      await pool.query(`INSERT INTO workers (id, expires_at) VALUES ($1, now() + make_interval(secs => $2))
        ON CONFLICT (id) DO UPDATE SET expires_at = excluded.expires_at`, [workerId, leaseSeconds]);
    },
    async liveWorkers(): Promise<number> {
      return (await pool.query('SELECT count(*)::int AS n FROM workers WHERE expires_at > now()')).rows[0].n;
    },
    async owned(workerId: string): Promise<Map<number, number>> {
      const r = await pool.query('SELECT id, fence FROM shards WHERE owner = $1', [workerId]);
      return new Map(r.rows.map((s) => [s.id, s.fence]));
    },
    async claim(workerId: string, count: number): Promise<number> {
      const r = await pool.query(`UPDATE shards SET owner = $1, fence = fence + 1 WHERE id IN (
          SELECT s.id FROM shards s LEFT JOIN workers w ON w.id = s.owner
          WHERE s.owner IS NULL OR w.expires_at <= now()
          ORDER BY s.id LIMIT $2 FOR UPDATE OF s SKIP LOCKED)`, [workerId, count]);
      return r.rowCount ?? 0;
    },
    async release(workerId: string, shards: number[]): Promise<void> {
      await pool.query('UPDATE shards SET owner = NULL, fence = fence + 1 WHERE owner = $1 AND id = ANY($2)', [workerId, shards]);
    },
    async leave(workerId: string): Promise<void> {
      await transaction(pool, async (c) => {
        await c.query('UPDATE shards SET owner = NULL, fence = fence + 1 WHERE owner = $1', [workerId]);
        await c.query('DELETE FROM workers WHERE id = $1', [workerId]);
      });
    },
    async housekeeping(): Promise<void> {
      await pool.query('SELECT maintain_delivered()');
      await pool.query(`DELETE FROM pending_revocations WHERE created_at < now() - interval '7 days'`);
      await pool.query(`DELETE FROM workers w WHERE expires_at < now() - interval '1 hour' AND NOT EXISTS (SELECT FROM shards WHERE owner = w.id)`);
    },

    // --- mailboxes ---
    async due(shards: number[], skip: string[], limit: number): Promise<Mailbox[]> {
      return (await pool.query(`SELECT ${COLUMNS} FROM mailboxes m JOIN users u ON u.id = m.user_id
        WHERE ${RUNNABLE} AND m.shard = ANY($1) AND m.next_check_at <= now() AND NOT (m.id = ANY($2))
        ORDER BY m.next_check_at LIMIT $3`, [shards, skip, limit])).rows;
    },
    /** Current settings, or null if it was paused, removed or disconnected. */
    async reload(id: string): Promise<Mailbox | null> {
      return (await pool.query(`SELECT ${COLUMNS} FROM mailboxes m JOIN users u ON u.id = m.user_id WHERE ${RUNNABLE} AND m.id = $1`, [id])).rows[0] ?? null;
    },
    /** gmail is null for people who use an app password: that one is for the courier only. */
    async credentials(m: Mailbox): Promise<{ mailbox: string; gmail: string | null; method: 'oauth' | 'app_password' } | null> {
      return (await pool.query(`SELECT c.sealed AS mailbox, g.sealed AS gmail, u.gmail_method AS method FROM mailbox_credentials c
        JOIN users u ON u.id = $2 LEFT JOIN gmail_credentials g ON g.user_id = u.id WHERE c.mailbox_id = $1`, [m.id, m.user_id])).rows[0] ?? null;
    },
    /**
     * Remembers which account this is. If the user points it at another one, old
     * message numbers mean nothing: UIDVALIDITY 0 never exists on a server, so the
     * next check starts over by date and skips what was already delivered.
     */
    async bindSource(m: Mailbox, l: Lease, key: Buffer): Promise<Mailbox> {
      if (m.source_key?.equals(key)) return m;
      return fenced(l, async (c) => {
        if (m.source_key) {
          for (const t of ['inflight', 'pop_messages', 'pop_state']) await c.query(`DELETE FROM ${t} WHERE mailbox_id = $1`, [m.id]);
        }
        const r = await c.query(`UPDATE mailboxes SET source_key = $2,
            uidvalidity = CASE WHEN source_key IS NULL OR uidvalidity IS NULL THEN uidvalidity ELSE 0 END,
            last_uid = CASE WHEN source_key IS NULL THEN last_uid ELSE 0 END
          WHERE id = $1 RETURNING uidvalidity, last_uid`, [m.id, key]);
        return { ...m, ...r.rows[0], source_key: key };
      });
    },
    /**
     * Gives POP messages the rising numbers the engine needs. `ids` is the complete
     * list, oldest first as far as we know. A new epoch starts everything over by
     * date when no known message is left, or when one that was gone is back: then
     * the server changed its IDs or briefly showed the wrong mailbox. `since` is
     * the date to start from in that case.
     */
    async numberPop(m: Mailbox, l: Lease, since: Date, ids: Buffer[]): Promise<Numbering> {
      return fenced(l, async (c) => {
        const { rows: [state] } = await c.query('SELECT epoch, next_n, since, since_up_to FROM pop_state WHERE mailbox_id = $1 FOR UPDATE', [m.id]);
        await c.query(`DELETE FROM pop_messages WHERE mailbox_id = $1 AND gone_since < now() - interval '30 days'`, [m.id]);
        const { rows } = await c.query('SELECT uidl_hash, n, gone_since IS NOT NULL AS gone FROM pop_messages WHERE mailbox_id = $1', [m.id]);
        let known = new Map(rows.map((r) => [(r.uidl_hash as Buffer).toString('hex'), r as { n: number; gone: boolean }]));
        const hex = ids.map((i) => i.toString('hex'));
        const here = hex.map((h) => known.get(h)).filter((k) => k !== undefined);
        const startOver = !state || (ids.length > 0 && known.size > 0 && (here.length === 0 || here.some((k) => k.gone)));
        const s: { epoch: number; next_n: number; since: Date | null; since_up_to: number } = startOver
          ? { epoch: (state?.epoch ?? 0) + 1, next_n: 1, since, since_up_to: ids.length } : state;
        if (startOver) { await c.query('DELETE FROM pop_messages WHERE mailbox_id = $1', [m.id]); known = new Map(); }
        const fresh = ids.filter((_, i) => !known.has(hex[i]!));
        const numbers = hex.map((h) => known.get(h)?.n ?? s.next_n++);
        if (fresh.length) {
          await c.query('INSERT INTO pop_messages (mailbox_id, uidl_hash, n) SELECT $1, * FROM unnest($2::bytea[], $3::bigint[])',
            [m.id, fresh, numbers.filter((_, i) => !known.has(hex[i]!))]);
        }
        const now = new Set(hex);
        const gone = rows.filter((r) => !startOver && !r.gone && !now.has((r.uidl_hash as Buffer).toString('hex'))).map((r) => r.uidl_hash);
        if (gone.length) await c.query('UPDATE pop_messages SET gone_since = now() WHERE mailbox_id = $1 AND uidl_hash = ANY($2)', [m.id, gone]);
        if (startOver || fresh.length) {
          await c.query(`INSERT INTO pop_state VALUES ($1, $2, $3, $4, $5) ON CONFLICT (mailbox_id)
            DO UPDATE SET epoch = excluded.epoch, next_n = excluded.next_n, since = excluded.since, since_up_to = excluded.since_up_to`, [m.id, s.epoch, s.next_n, s.since, s.since_up_to]);
        }
        return { epoch: s.epoch, next: s.next_n, numbers, since: s.since, sinceUpTo: s.since_up_to };
      });
    },
    /** Only if the user hasn't picked another label meanwhile. */
    async setLabel(m: Mailbox, l: Lease, labelId: string | null): Promise<void> {
      await fenced(l, (c) => c.query('UPDATE mailboxes SET label_id = $2 WHERE id = $1 AND label_name = $3', [m.id, labelId, m.label_name]));
    },
    async takeRevocation(): Promise<{ user_id: string; sealed: string } | null> {
      return (await pool.query(`UPDATE pending_revocations SET next_try_at = now() + interval '5 minutes' WHERE user_id = (
          SELECT user_id FROM pending_revocations WHERE next_try_at <= now() ORDER BY next_try_at LIMIT 1 FOR UPDATE SKIP LOCKED)
        RETURNING user_id, sealed`)).rows[0] ?? null;
    },
    async revocationDone(userId: string): Promise<void> {
      await pool.query('DELETE FROM pending_revocations WHERE user_id = $1', [userId]);
    },
    async setPosition(m: Mailbox, l: Lease, uidvalidity: number, lastUid: number): Promise<void> {
      await fenced(l, async (c) => {
        await c.query(`DELETE FROM inflight WHERE mailbox_id = $1 AND uidvalidity <> $2 AND status <> 'failed'`, [m.id, uidvalidity]);
        await c.query('UPDATE mailboxes SET uidvalidity = $2, last_uid = $3 WHERE id = $1', [m.id, uidvalidity, lastUid]);
      });
    },
    /** No free connection to this mail server right now. */
    async defer(m: Mailbox, l: Lease, seconds: number): Promise<void> {
      await fenced(l, (c) => c.query('UPDATE mailboxes SET next_check_at = now() + make_interval(secs => $2) WHERE id = $1', [m.id, seconds]));
    },
    async checked(m: Mailbox, l: Lease, nextSeconds: number): Promise<void> {
      await fenced(l, (c) => c.query(`UPDATE mailboxes SET checked_at = now(), next_check_at = now() + make_interval(secs => $2),
        failures = 0, auth_failures = 0, last_error = NULL WHERE id = $1 AND secret_version = $3`, [m.id, nextSeconds, m.secret_version]));
    },
    async checkFailed(m: Mailbox, l: Lease, e: SyncError, nextSeconds: number): Promise<void> {
      await fenced(l, async (c) => {
        const r = await c.query(`UPDATE mailboxes SET failures = failures + 1, last_error = $2, next_check_at = now() + make_interval(secs => $3),
            auth_failures = CASE WHEN $4 THEN auth_failures + 1 ELSE auth_failures END,
            state = CASE WHEN $4 AND auth_failures + 1 >= $5 AND state = 'active' THEN 'needs_password' ELSE state END
          WHERE id = $1 AND secret_version = $6`, [m.id, e.code, nextSeconds, e.kind === 'login', MAX_LOGIN_FAILURES, m.secret_version]);
        if (r.rowCount && e.kind === 'revoked') await c.query(`UPDATE users SET gmail_state = 'revoked' WHERE id = $1 AND gmail_state = 'connected'`, [m.user_id]);
      });
    },

    // --- messages ---
    async alreadyDelivered(m: Mailbox, keys: Buffer[]): Promise<Set<string>> {
      if (!keys.length) return new Set();
      const r = await pool.query('SELECT message_key FROM delivered WHERE mailbox_id = $1 AND message_key = ANY($2)', [m.id, keys]);
      return new Set(r.rows.map((x) => (x.message_key as Buffer).toString('hex')));
    },
    async skipTo(m: Mailbox, l: Lease, uid: number): Promise<void> {
      await fenced(l, (c) => c.query('UPDATE mailboxes SET last_uid = greatest(last_uid, $2) WHERE id = $1', [m.id, uid]));
    },
    /** Written before the delivery starts, so a crash can never lose the message. */
    async begin(m: Mailbox, l: Lease, uidvalidity: number, uid: number, key: Buffer): Promise<void> {
      await fenced(l, async (c) => {
        const r = await c.query('UPDATE mailboxes SET last_uid = $2 WHERE id = $1 AND uidvalidity = $3 AND last_uid < $2', [m.id, uid, uidvalidity]);
        if (!r.rowCount) throw new SyncError('lease', 'position_moved');
        await c.query(`INSERT INTO inflight (mailbox_id, uidvalidity, uid, message_key, status, next_try_at)
          VALUES ($1, $2, $3, $4, 'sending', now() + make_interval(secs => $5))`, [m.id, uidvalidity, uid, key, sendingSeconds]);
      });
    },
    async dueRetries(m: Mailbox, uidvalidity: number): Promise<Retry[]> {
      return (await pool.query(`SELECT uid, message_key, attempts FROM inflight WHERE mailbox_id = $1 AND uidvalidity = $2
        AND status <> 'failed' AND next_try_at <= now() ORDER BY uid LIMIT 50`, [m.id, uidvalidity])).rows;
    },
    /** False if it has been tried too often; it is then listed as failed. */
    async beginRetry(m: Mailbox, l: Lease, uidvalidity: number, r: Retry): Promise<boolean> {
      return fenced(l, async (c) => {
        const giveUp = r.attempts >= MAX_ATTEMPTS;
        const q = await c.query(`UPDATE inflight SET attempts = attempts + 1, status = $4, next_try_at = now() + make_interval(secs => $5),
            error = CASE WHEN $4 = 'failed' THEN coalesce(error, 'interrupted') ELSE error END
          WHERE mailbox_id = $1 AND uidvalidity = $2 AND uid = $3 AND status <> 'failed' AND next_try_at <= now()`,
          [m.id, uidvalidity, r.uid, giveUp ? 'failed' : 'sending', sendingSeconds]);
        return !giveUp && !!q.rowCount;
      });
    },
    /** Not fenced on purpose: Gmail has the message, and that is worth recording either way. */
    async delivered(m: Mailbox, uidvalidity: number, uid: number, key: Buffer): Promise<void> {
      await transaction(pool, async (c) => {
        await c.query('DELETE FROM inflight WHERE mailbox_id = $1 AND uidvalidity = $2 AND uid = $3', [m.id, uidvalidity, uid]);
        const alive = await c.query('UPDATE mailboxes SET delivered = delivered + 1 WHERE id = $1', [m.id]);
        if (alive.rowCount) await c.query('INSERT INTO delivered (mailbox_id, message_key) VALUES ($1, $2) ON CONFLICT DO NOTHING', [m.id, key]);
      });
    },
    async forget(m: Mailbox, uidvalidity: number, uid: number): Promise<void> {
      await pool.query('DELETE FROM inflight WHERE mailbox_id = $1 AND uidvalidity = $2 AND uid = $3', [m.id, uidvalidity, uid]);
    },
    /** A service problem isn't the message's fault, so it doesn't use up an attempt. */
    async postpone(m: Mailbox, uidvalidity: number, uid: number, e: SyncError): Promise<void> {
      await pool.query(`UPDATE inflight SET error = $4, next_try_at = now() + make_interval(secs => ($5::float8[])[least(attempts, 4)]),
          attempts = CASE WHEN $6 THEN attempts ELSE greatest(attempts - 1, 1) END,
          status = CASE WHEN $6 AND attempts >= $7 THEN 'failed' ELSE 'retry' END
        WHERE mailbox_id = $1 AND uidvalidity = $2 AND uid = $3`, [m.id, uidvalidity, uid, e.code, RETRY_SECONDS.map((s) => s / retrySpeedup), e.kind === 'message', MAX_ATTEMPTS]);
    },
  };
}
