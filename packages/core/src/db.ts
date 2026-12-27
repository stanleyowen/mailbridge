import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';

pg.types.setTypeParser(20, Number); // bigint: IMAP numbers are 32-bit, counters stay far below 2^53

export type Pool = pg.Pool;
export type Client = pg.PoolClient;

export function createPool(connectionString: string, max = 10): Pool {
  const pool = new pg.Pool({ connectionString, max, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000, statement_timeout: 30_000,
    // A frozen process must not keep rows locked for everyone else.
    idle_in_transaction_session_timeout: 10_000 });
  pool.on('error', () => {}); // an idle connection dropped; the next query reconnects
  return pool;
}

export async function transaction<T>(pool: Pool, fn: (c: Client) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  let broken: Error | undefined;
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK').catch((r: Error) => { broken = r; });
    throw e;
  } finally {
    c.release(broken);
  }
}

/** Applies new files from migrations/ in order, each in its own transaction. */
export async function migrate(pool: Pool): Promise<string[]> {
  const dir = new URL('../migrations/', import.meta.url);
  const files = (await readdir(dir)).filter((f) => /^\d{3}_\w+\.sql$/.test(f)).sort();
  const applied: string[] = [];
  await pool.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  for (const name of files) {
    await transaction(pool, async (c) => {
      await c.query('SELECT pg_advisory_xact_lock(7301000)');
      if ((await c.query('SELECT 1 FROM schema_migrations WHERE name = $1', [name])).rowCount) return;
      await c.query(await readFile(new URL(name, dir), 'utf8'));
      await c.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
      applied.push(name);
    });
  }
  return applied;
}
