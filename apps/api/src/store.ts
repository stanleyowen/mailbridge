import { createHash, createHmac, randomBytes } from 'node:crypto';
import { transaction, type Client, type Pool } from '@mailbridge/core/db';
import type { Picture } from './google.ts';

export const MAX_MAILBOXES = 3;
const SESSION_DAYS = 30;
const HOLD_MINUTES = 15;
/** The worker stops after 3 refused logins. New or changed passwords get one try, so the answer comes at once. */
const ONE_TRY_LEFT = 2;

export interface User { id: string; google_sub: string; email: string; gmail_state: 'none' | 'waitlist' | 'connected' | 'revoked'; gmail_method: 'oauth' | 'app_password'; created_at: Date }
export interface NewMailbox { sealed: string; name: string; label: string | null; includeDays: number; protocol: 'imap' | 'pop' }

const hashToken = (t: string) => createHash('sha256').update(t).digest();
const MAILBOX = `m.id, m.name, m.state, m.label_name AS label, m.protocol, m.last_error AS error, m.checked_at AS "checkedAt", m.delivered, m.created_at AS "createdAt",
  (SELECT count(*)::int FROM inflight i WHERE i.mailbox_id = m.id AND i.status = 'failed') AS failed`;

export type ApiStore = ReturnType<typeof createApiStore>;
export function createApiStore(pool: Pool, limitKey: Buffer) {
  /** Locks the settings row, so two people can't both take the last place. */
  async function placeFree(c: Client, userId: string): Promise<boolean> {
    const { rows: [s] } = await c.query('SELECT gmail_places, gmail_places_used FROM service FOR UPDATE');
    if (s.gmail_places === null) return true;
    const { rows: [h] } = await c.query(`SELECT count(*)::int AS n FROM users WHERE gmail_place = 'held' AND place_held_until > now() AND id <> $1`, [userId]);
    return s.gmail_places_used + h.n < s.gmail_places;
  }

  return {
    async status(): Promise<{ signupsOpen: boolean; placesLeft: boolean; delivering: boolean }> {
      return (await pool.query(`SELECT signups_open AS "signupsOpen", gmail_places IS NULL OR gmail_places_used +
        (SELECT count(*) FROM users WHERE gmail_place = 'held' AND place_held_until > now()) < gmail_places AS "placesLeft",
        EXISTS (SELECT FROM workers WHERE expires_at > now()) AS delivering FROM service`)).rows[0];
    },

    /** False once `max` is passed within the window. Shared by every copy of the api. */
    async allow(name: string, subject: string, max: number, seconds: number): Promise<boolean> {
      const key = createHmac('sha256', limitKey).update(JSON.stringify([name, subject])).digest().subarray(0, 16);
      const r = await pool.query(`INSERT INTO rate_limits AS l (key, until, count) VALUES ($1, now() + make_interval(secs => $2), 1)
        ON CONFLICT (key) DO UPDATE SET count = CASE WHEN l.until <= now() THEN 1 ELSE l.count + 1 END,
          until = CASE WHEN l.until <= now() THEN excluded.until ELSE l.until END RETURNING count`, [key, seconds]);
      return r.rows[0].count <= max;
    },
    async cleanup(): Promise<void> {
      await pool.query('DELETE FROM rate_limits WHERE until < now()');
      await pool.query('DELETE FROM sessions WHERE expires_at < now()');
    },

    // --- accounts ---
    async userBySub(sub: string): Promise<User | null> {
      return (await pool.query('SELECT id, google_sub, email, gmail_state, gmail_method, created_at FROM users WHERE google_sub = $1', [sub])).rows[0] ?? null;
    },
    async signUp(sub: string, email: string, early = false): Promise<string | null> {
      const r = await pool.query(`INSERT INTO users (google_sub, email) SELECT $1, $2 FROM service WHERE signups_open OR $3
        ON CONFLICT (google_sub) DO UPDATE SET email = excluded.email RETURNING id`, [sub, email, early]);
      return r.rows[0]?.id ?? null;
    },
    async setEmail(id: string, email: string): Promise<void> {
      await pool.query('UPDATE users SET email = $2 WHERE id = $1 AND email <> $2', [id, email]);
    },
    /** null: they have none at Google any more. */
    async setPicture(userId: string, p: Picture | null): Promise<void> {
      if (!p) await pool.query('DELETE FROM pictures WHERE user_id = $1', [userId]);
      else await pool.query('INSERT INTO pictures (user_id, type, image) VALUES ($1, $2, $3) ON CONFLICT (user_id) DO UPDATE SET type = excluded.type, image = excluded.image', [userId, p.type, p.image]);
    },
    /** As a data: address, which the website's content policy allows. */
    async picture(userId: string): Promise<string | null> {
      const p = (await pool.query('SELECT type, image FROM pictures WHERE user_id = $1', [userId])).rows[0] as Picture | undefined;
      return p ? `data:${p.type};base64,${p.image.toString('base64')}` : null;
    },
    async createSession(userId: string): Promise<string> {
      const token = randomBytes(32).toString('base64url');
      await pool.query('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))', [hashToken(token), userId, SESSION_DAYS]);
      return token;
    },
    async session(token: string): Promise<User | null> {
      return (await pool.query(`SELECT u.id, u.google_sub, u.email, u.gmail_state, u.gmail_method, u.created_at FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1 AND s.expires_at > now()`, [hashToken(token)])).rows[0] ?? null;
    },
    async endSession(token: string): Promise<void> { await pool.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]); },
    async endAllSessions(userId: string): Promise<void> { await pool.query('DELETE FROM sessions WHERE user_id = $1', [userId]); },
    async deleteAccount(userId: string): Promise<void> {
      await transaction(pool, async (c) => {
        await c.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
        await c.query('SELECT release_gmail($1)', [userId]);
        await c.query('DELETE FROM users WHERE id = $1', [userId]); // everything else goes with it
      });
    },
    async exportAll(userId: string) {
      const picture = await this.picture(userId);
      const user = (await pool.query(`SELECT id, google_sub AS "googleId", email, gmail_state AS "gmailState", gmail_method AS "gmailMethod", created_at AS "createdAt" FROM users WHERE id = $1`, [userId])).rows[0];
      const mailboxes = (await pool.query(`SELECT ${MAILBOX}, m.include_days AS "includeDays" FROM mailboxes m WHERE m.user_id = $1 ORDER BY m.created_at`, [userId])).rows;
      const sessions = (await pool.query('SELECT created_at AS "createdAt", expires_at AS "expiresAt" FROM sessions WHERE user_id = $1 ORDER BY created_at', [userId])).rows;
      return { user: { ...user, picture }, mailboxes, sessions };
    },

    // --- Gmail ---
    /** Keeps a place while the user is at Google. False: they are on the waitlist. */
    async holdPlace(userId: string): Promise<boolean> {
      return transaction(pool, async (c) => {
        const free = await placeFree(c, userId);
        const r = await c.query(`UPDATE users SET
            gmail_state = CASE WHEN gmail_place <> 'used' AND NOT $2 AND gmail_state = 'none' THEN 'waitlist' ELSE gmail_state END,
            place_held_until = CASE WHEN gmail_place <> 'used' AND $2 THEN now() + make_interval(mins => $3) END,
            gmail_place = CASE WHEN gmail_place = 'used' THEN 'used' WHEN $2 THEN 'held' ELSE 'none' END
          WHERE id = $1 RETURNING gmail_place`, [userId, free, HOLD_MINUTES]);
        return r.rows[0]?.gmail_place !== 'none' && !!r.rowCount;
      });
    },
    /** False if the hold ran out and somebody else took the last place. */
    async connectGmail(user: User, sealed: string): Promise<boolean> {
      return transaction(pool, async (c) => {
        const free = await placeFree(c, user.id);
        const { rows: [u] } = await c.query(`SELECT gmail_place FROM users WHERE id = $1 FOR UPDATE`, [user.id]);
        if (!u) return false;
        if (u.gmail_place !== 'used') {
          if (!free) {
            await c.query(`UPDATE users SET gmail_state = 'waitlist', gmail_place = 'none', place_held_until = NULL WHERE id = $1`, [user.id]);
            return false;
          }
          await c.query('UPDATE service SET gmail_places_used = gmail_places_used + 1');
        }
        await c.query(`INSERT INTO gmail_credentials (user_id, sealed) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET sealed = $2, updated_at = now()`, [user.id, sealed]);
        await c.query(`UPDATE users SET gmail_state = 'connected', gmail_method = 'oauth', gmail_place = 'used', place_held_until = NULL WHERE id = $1`, [user.id]);
        await c.query('DELETE FROM gmail_app_credentials WHERE user_id = $1', [user.id]);
        // Revoking an older permission would also end this new one.
        await c.query('DELETE FROM pending_revocations WHERE google_sub = $1', [user.google_sub]);
        await c.query('UPDATE mailboxes SET next_check_at = now(), failures = 0, last_error = NULL, secret_version = secret_version + 1 WHERE user_id = $1', [user.id]);
        return true;
      });
    },
    async disconnectGmail(userId: string): Promise<void> {
      await transaction(pool, async (c) => {
        await c.query(`UPDATE users SET gmail_state = 'none' WHERE id = $1 AND gmail_state IN ('connected', 'revoked')`, [userId]);
        await c.query('SELECT release_gmail($1)', [userId]);
        await c.query('DELETE FROM gmail_app_credentials WHERE user_id = $1', [userId]);
      });
    },
    /** Takes none of Google's places. False if Google's permission is in use: that one is safer, so it has to be given up on purpose. */
    async saveAppPassword(userId: string, sealed: string): Promise<boolean> {
      return transaction(pool, async (c) => {
        const { rows: [u] } = await c.query('SELECT gmail_state, gmail_method FROM users WHERE id = $1 FOR UPDATE', [userId]);
        if (!u || (u.gmail_state === 'connected' && u.gmail_method === 'oauth')) return false;
        await c.query('SELECT release_gmail($1)', [userId]);
        await c.query(`INSERT INTO gmail_app_credentials (user_id, sealed) VALUES ($1, $2)
          ON CONFLICT (user_id) DO UPDATE SET sealed = $2, updated_at = now(), checked_at = NULL, error = NULL`, [userId, sealed]);
        await c.query(`UPDATE users SET gmail_state = 'connected', gmail_method = 'app_password', place_held_until = NULL,
          gmail_place = CASE WHEN gmail_place = 'used' THEN 'used' ELSE 'none' END WHERE id = $1`, [userId]);
        // Mailboxes from before app passwords have to ask for their password once more; one try is enough to find out.
        await c.query('UPDATE mailboxes SET next_check_at = now(), failures = 0, last_error = NULL, auth_failures = $2, secret_version = secret_version + 1 WHERE user_id = $1', [userId, ONE_TRY_LEFT]);
        return true;
      });
    },
    /** What the courier found out. null if there is no app password. */
    async appPassword(userId: string): Promise<{ checkedAt: string | null; error: string | null } | null> {
      return (await pool.query('SELECT checked_at AS "checkedAt", error FROM gmail_app_credentials WHERE user_id = $1', [userId])).rows[0] ?? null;
    },

    // --- mailboxes: always limited to their owner ---
    async mailboxes(userId: string) {
      return (await pool.query(`SELECT ${MAILBOX} FROM mailboxes m WHERE m.user_id = $1 ORDER BY m.created_at`, [userId])).rows;
    },
    async addMailbox(userId: string, b: NewMailbox): Promise<{ id: string } | 'too_many' | 'gmail_not_connected'> {
      return transaction(pool, async (c) => {
        const { rows: [u] } = await c.query('SELECT gmail_state FROM users WHERE id = $1 FOR UPDATE', [userId]);
        if (u?.gmail_state !== 'connected') return 'gmail_not_connected';
        const { rows: [n] } = await c.query('SELECT count(*)::int AS n FROM mailboxes WHERE user_id = $1', [userId]);
        if (n.n >= MAX_MAILBOXES) return 'too_many';
        const { rows: [m] } = await c.query('INSERT INTO mailboxes (user_id, name, label_name, include_days, auth_failures, protocol) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
          [userId, b.name, b.label, b.includeDays, ONE_TRY_LEFT, b.protocol]);
        await c.query('INSERT INTO mailbox_credentials (mailbox_id, sealed) VALUES ($1, $2)', [m.id, b.sealed]);
        return { id: m.id as string };
      });
    },
    async replacePassword(userId: string, id: string, sealed: string, protocol: 'imap' | 'pop'): Promise<boolean> {
      return transaction(pool, async (c) => {
        const r = await c.query(`UPDATE mailboxes SET state = 'active', auth_failures = $3, failures = 0, last_error = NULL, next_check_at = now(), secret_version = secret_version + 1, protocol = $4
          WHERE id = $1 AND user_id = $2`, [id, userId, ONE_TRY_LEFT, protocol]);
        if (!r.rowCount) return false;
        await c.query('UPDATE mailbox_credentials SET sealed = $2, updated_at = now() WHERE mailbox_id = $1', [id, sealed]);
        return true;
      });
    },
    async changeMailbox(userId: string, id: string, p: { name?: string; label?: string | null; paused?: boolean }): Promise<boolean> {
      const r = await pool.query(`UPDATE mailboxes SET
          name = coalesce($3, name),
          label_id = CASE WHEN $4 AND label_name IS DISTINCT FROM $5 THEN NULL ELSE label_id END,
          label_name = CASE WHEN $4 THEN $5 ELSE label_name END,
          state = CASE WHEN $6::boolean IS NULL OR state = 'needs_password' THEN state WHEN $6 THEN 'paused' ELSE 'active' END,
          next_check_at = CASE WHEN $4 OR $6 = false THEN now() ELSE next_check_at END
        WHERE id = $1 AND user_id = $2`, [id, userId, p.name ?? null, p.label !== undefined, p.label ?? null, p.paused ?? null]);
      return !!r.rowCount;
    },
    async removeMailbox(userId: string, id: string): Promise<boolean> {
      return !!(await pool.query('DELETE FROM mailboxes WHERE id = $1 AND user_id = $2', [id, userId])).rowCount;
    },
  };
}
