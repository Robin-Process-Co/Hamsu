import { Pool, type PoolClient, type QueryResultRow } from "pg";
import { logError } from "@hamsu/shared";
import { describeUnexpectedError } from "./unexpected-error.filter";

let pool: Pool | null = null;

export function getPool(): Pool {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    if (!url) {
      throw new Error("DATABASE_URL is required");
    }
    pool = new Pool({ connectionString: url, max: 10 });
    // Without a listener a database restart ends the process, and Node prints the whole error. A client in
    // use reports the loss on itself; its query is rejected on its own, so nothing is left to do there.
    pool.on("connect", (client) => client.on("error", () => undefined));
    pool.on("error", (err) => logError("identity-service", "database_connection_lost", describeUnexpectedError(err)));
  }
  return pool;
}

export async function query<T extends QueryResultRow>(
  text: string,
  params?: unknown[],
): Promise<{ rows: T[]; rowCount: number }> {
  const result = await getPool().query<T>(text, params);
  return { rows: result.rows, rowCount: result.rowCount ?? 0 };
}

/** `query` on one connection, for reads that belong to its transaction. */
export function queryOn(client: PoolClient): typeof query {
  return async <T extends QueryResultRow>(text: string, params?: unknown[]) => {
    const result = await client.query<T>(text, params);
    return { rows: result.rows, rowCount: result.rowCount ?? 0 };
  };
}

export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const value = await fn(client);
    await client.query("COMMIT");
    return value;
  } catch (err) {
    await client.query("ROLLBACK");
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
