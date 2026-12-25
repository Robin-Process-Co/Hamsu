import { Pool, type PoolClient, type QueryResultRow } from "pg";

let pool: Pool | null = null;

export type Db = Pool | PoolClient;

export function getPool(): Pool {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is required");
    pool = new Pool({ connectionString: url, max: Number(process.env.DB_POOL_MAX || 10) });
    // A connection that waits in the pool reports the loss of its server here. Without a listener that
    // "error" event ends the process at every restart of PostgreSQL; the pool has already dropped it.
    pool.on("error", (err) => {
      console.log(JSON.stringify({ service: "opportunity-service", event: "db_idle_connection_lost", code: (err as { code?: string }).code ?? null }));
    });
  }
  return pool;
}

export async function closePool(): Promise<void> {
  const current = pool;
  pool = null;
  if (current) await current.end();
}

export async function query<T extends QueryResultRow>(
  text: string,
  params?: unknown[],
  db: Db = getPool(),
): Promise<T[]> {
  const result = await db.query<T>(text, params as never[]);
  return result.rows;
}

/** Runs `fn` in one PostgreSQL transaction; any throw rolls everything back. */
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const value = await fn(client);
    await client.query("COMMIT");
    return value;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // The original error is the one worth reporting.
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function pingDb(): Promise<boolean> {
  try {
    await getPool().query("SELECT 1");
    return true;
  } catch {
    return false;
  }
}
