import pg from "pg";
import { env } from "../config/env";

// BIGSERIAL columns come back as strings by default; seq and ids are safe integers here.
pg.types.setTypeParser(20, (value) => Number(value));

let pool: pg.Pool | null = null;

export function getPool(): pg.Pool {
  if (!env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required");
  }

  if (!pool) {
    // Local Postgres usually has no SSL; Neon needs SSL.
    const isLocal = /localhost|127\.0\.0\.1/.test(env.DATABASE_URL);
    pool = new pg.Pool({
      connectionString: env.DATABASE_URL,
      ssl: isLocal ? undefined : { rejectUnauthorized: false }
    });
  }

  return pool;
}

export function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<pg.QueryResult<T>> {
  return getPool().query<T>(text, params);
}

export async function closePool(): Promise<void> {
  if (pool) {
    const current = pool;
    pool = null;
    await current.end();
  }
}
