import type { Pool } from '@mailbridge/core/db';

export interface Credential { user_id: string; sealed: string; error: string | null; checked: boolean }

/** All the courier may see of the database. */
export const createCourierStore = (pool: Pool) => ({
  async credential(userId: string): Promise<Credential | null> {
    return (await pool.query('SELECT user_id, sealed, error, checked_at IS NOT NULL AS checked FROM gmail_app_credentials WHERE user_id = $1', [userId])).rows[0] ?? null;
  },
  async untried(): Promise<Credential[]> {
    return (await pool.query('SELECT user_id, sealed, error, false AS checked FROM gmail_app_credentials WHERE checked_at IS NULL ORDER BY updated_at LIMIT 20')).rows;
  },
  /** Does nothing if the person has entered another one meanwhile. */
  async result(c: Credential, error: string | null): Promise<void> {
    await pool.query('UPDATE gmail_app_credentials SET checked_at = now(), error = $3 WHERE user_id = $1 AND sealed = $2', [c.user_id, c.sealed, error]);
  },
});
export type CourierStore = ReturnType<typeof createCourierStore>;
