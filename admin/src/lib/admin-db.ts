import { readFileSync } from "fs";
import { Pool, type PoolClient, type QueryResultRow } from "pg";

let pool: Pool | null = null;
let schemaReady: Promise<void> | null = null;

/**
 * Address and login of the Admin database: ADMIN_DB_URL, else the Vault-rendered file named by
 * ADMIN_DB_URL_FILE. The value is never logged.
 */
export function adminDbUrl(): string {
  const file = process.env.ADMIN_DB_URL_FILE?.trim();
  const url = process.env.ADMIN_DB_URL?.trim() || (file ? readFileSync(file, "utf8").trim() : "");
  if (!url) throw new Error("ADMIN_DB_URL is required");
  return url;
}

/**
 * Without a listener the loss of a connection ends the process, so a database restart would end the
 * panel. A client in use reports the loss on itself; its query is rejected on its own.
 */
export function surviveLostConnections(target: Pool, name: string): Pool {
  target.on("connect", (client) => client.on("error", () => undefined));
  target.on("error", (err) => {
    console.error(JSON.stringify({ service: "admin-panel", event: "database_connection_lost", pool: name, code: (err as { code?: string }).code ?? null }));
  });
  return target;
}

export function getAdminPool(): Pool {
  if (!pool) {
    pool = surviveLostConnections(new Pool({ connectionString: adminDbUrl() }), "admin");
  }
  return pool;
}

export async function query<T extends QueryResultRow>(
  text: string,
  params?: unknown[],
): Promise<{ rows: T[]; rowCount: number }> {
  await ensureAdminSchema();
  const result = await getAdminPool().query<T>(text, params);
  return { rows: result.rows, rowCount: result.rowCount ?? 0 };
}

export async function withAdminTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  await ensureAdminSchema();
  const client = await getAdminPool().connect();
  try {
    await client.query("BEGIN");
    const value = await fn(client);
    await client.query("COMMIT");
    return value;
  } catch (err) {
    // On a lost connection the rollback fails as well; the first error is the one to report.
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Renewals at the identity provider that may run at the same time in this process. */
export const RENEWAL_CONNECTIONS = 4;
const RENEWAL_WAIT_MS = 10_000;
let renewalPool: Pool | null = null;

/**
 * Runs `fn` while no other process or request renews the same session. The wait for the identity
 * provider happens inside, so it has connections of its own: a silent provider cannot use up those
 * of the panel. The lock is not the session row, so reading and ending the session never wait.
 */
export async function withRenewalLock<T>(sessionId: string, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  await ensureAdminSchema();
  renewalPool ??= new Pool({
    connectionString: adminDbUrl(),
    max: RENEWAL_CONNECTIONS,
    connectionTimeoutMillis: RENEWAL_WAIT_MS,
    allowExitOnIdle: true,
  });
  if (renewalPool.listenerCount("error") === 0) renewalPool.on("error", () => undefined);
  const client = await renewalPool.connect();
  // The connection may break while the identity provider is awaited; the next statement reports it.
  const broken = () => undefined;
  client.on("error", broken);
  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL lock_timeout = ${RENEWAL_WAIT_MS}`);
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`admin_session_renewal:${sessionId}`]);
    const value = await fn(client);
    await client.query("COMMIT");
    return value;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.off("error", broken);
    client.release();
  }
}

/**
 * Refuses to work with a database that is not provisioned, or with a login that could rewrite the
 * audit trail (D-190). The tables are created at release by the owner of the database
 * (infra/postgres/admin-schema.sql); this application has no right to do that.
 */
export async function ensureAdminSchema(): Promise<void> {
  schemaReady ??= verifyAdminDatabase().catch((err) => {
    schemaReady = null;
    throw err;
  });
  await schemaReady;
}

const APPEND_ONLY_TABLES = ["admin_panel_audit", "admin_config_approval", "admin_config_draft_event"];

async function verifyAdminDatabase(): Promise<void> {
  const { rows } = await getAdminPool().query<{ present: number; changeable: boolean | null }>(
    `SELECT count(*)::int AS present,
            bool_or(has_table_privilege(oid, 'UPDATE, DELETE, TRUNCATE') OR has_any_column_privilege(oid, 'UPDATE')) AS changeable
       FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relname = ANY($1)`,
    [APPEND_ONLY_TABLES],
  );
  if (rows[0].present !== APPEND_ONLY_TABLES.length) throw new Error("ADMIN_DATABASE_NOT_PROVISIONED");
  if (rows[0].changeable) throw new Error("ADMIN_DATABASE_LOGIN_CAN_CHANGE_AUDIT");
}
