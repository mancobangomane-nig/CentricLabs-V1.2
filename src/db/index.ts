import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export type AppPgDatabase = NodePgDatabase<typeof schema>;

export function isPostgresConfigured(): boolean {
  return Boolean(
    process.env.SQL_HOST?.trim() &&
      process.env.SQL_USER?.trim() &&
      process.env.SQL_DB_NAME?.trim()
  );
}

/**
 * Creates or returns the singleton PostgreSQL connection pool using the Object Method
 * (SQL_HOST, SQL_USER, SQL_PASSWORD, SQL_DB_NAME). Never initiates eager connections at module load.
 */
export const createPool = (): Pool => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env.SQL_HOST,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      database: process.env.SQL_DB_NAME,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 15000,
    });

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

let cachedDb: AppPgDatabase | null = null;

export function getDb(): AppPgDatabase {
  if (!cachedDb) {
    const pool = createPool();
    cachedDb = drizzle(pool, { schema });
  }
  return cachedDb;
}

/**
 * Lazy health check called exclusively from /readyz or operational diagnostics (never at startup).
 */
export async function checkDbHealth(): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  if (!isPostgresConfigured()) {
    return { ok: false, latencyMs: 0, error: 'PostgreSQL environment variables not configured.' };
  }
  const start = Date.now();
  try {
    const database = getDb();
    await database.execute(sql`SELECT 1 AS ok`);
    return { ok: true, latencyMs: Date.now() - start };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : 'Database connectivity check failed.',
    };
  }
}

export async function closeDbPool(): Promise<void> {
  if (global._postgresPool) {
    const pool = global._postgresPool;
    global._postgresPool = undefined;
    cachedDb = null;
    await pool.end();
  }
}
