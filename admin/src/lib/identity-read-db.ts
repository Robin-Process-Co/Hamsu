import { readFileSync } from "fs";
import { Pool, type QueryResultRow } from "pg";
import { surviveLostConnections } from "./admin-db";

let identityReadPool: Pool | null = null;
let readOnlyProof: Promise<void> | null = null;

const MUTATING_PRIVILEGES = ["INSERT", "UPDATE", "DELETE", "TRUNCATE"] as const;

/**
 * Read connection URL: IDENTITY_DATABASE_READ_URL, else the Vault-rendered file named by
 * IDENTITY_DATABASE_READ_URL_FILE. Never falls back to a writable URL; the value is not logged.
 */
function identityReadUrl(): string | undefined {
  const direct = process.env.IDENTITY_DATABASE_READ_URL?.trim();
  if (direct) return direct;
  const file = process.env.IDENTITY_DATABASE_READ_URL_FILE?.trim();
  if (!file) return undefined;
  try {
    return readFileSync(file, "utf8").trim() || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Dedicated D-058 / D-142 identity read pool.
 * Uses the read-only URL only. Does not fall back to a writable URL.
 */
export function getIdentityReadPool(): Pool {
  if (!identityReadPool) {
    const url = identityReadUrl();
    if (!url) {
      throw new Error("IDENTITY_DATABASE_READ_URL_UNCONFIGURED");
    }
    identityReadPool = surviveLostConnections(new Pool({ connectionString: url }), "identity-read");
  }
  return identityReadPool;
}

async function queryWithoutPrivilegeGate<T extends QueryResultRow>(
  text: string,
  params?: unknown[],
): Promise<{ rows: T[]; rowCount: number }> {
  const client = await getIdentityReadPool().connect();
  try {
    await client.query("SET default_transaction_read_only = on");
    await client.query("BEGIN READ ONLY");
    const result = await client.query<T>(text, params);
    await client.query("COMMIT");
    return { rows: result.rows, rowCount: result.rowCount ?? 0 };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Connection may already be closed.
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Fail closed unless the directory role cannot mutate public identity tables.
 */
export async function assertIdentityReadOnlyRole(): Promise<void> {
  if (!readOnlyProof) {
    readOnlyProof = (async () => {
      const report = await inspectIdentityReadPrivileges();
      if (report.canMutate) {
        throw new Error("IDENTITY_DATABASE_READ_ROLE_NOT_READONLY");
      }
    })().catch((err) => {
      readOnlyProof = null;
      throw err;
    });
  }
  await readOnlyProof;
}

export async function identityReadQuery<T extends QueryResultRow>(
  text: string,
  params?: unknown[],
): Promise<{ rows: T[]; rowCount: number }> {
  await assertIdentityReadOnlyRole();
  return queryWithoutPrivilegeGate<T>(text, params);
}

export type IdentityReadPrivilegeReport = {
  role: string;
  canMutate: boolean;
  mutatingPrivileges: string[];
};

/**
 * Proves whether the directory connection role can mutate identity tables.
 * Does not change grants.
 */
export async function inspectIdentityReadPrivileges(): Promise<IdentityReadPrivilegeReport> {
  const roleRow = await queryWithoutPrivilegeGate<{ current_user: string }>(
    "SELECT current_user",
  );
  const role = roleRow.rows[0]?.current_user || "";
  const tables = await queryWithoutPrivilegeGate<{ tablename: string }>(
    `SELECT tablename
     FROM pg_tables
     WHERE schemaname = 'public'
     ORDER BY tablename`,
  );
  const mutatingPrivileges: string[] = [];
  for (const table of tables.rows) {
    for (const privilege of MUTATING_PRIVILEGES) {
      const check = await queryWithoutPrivilegeGate<{ allowed: boolean }>(
        `SELECT has_table_privilege(current_user, $1, $2) AS allowed`,
        [`public.${table.tablename}`, privilege],
      );
      if (check.rows[0]?.allowed) {
        mutatingPrivileges.push(`${table.tablename}:${privilege}`);
      }
    }
  }
  return {
    role,
    canMutate: mutatingPrivileges.length > 0,
    mutatingPrivileges,
  };
}

export async function closeIdentityReadPoolForTests(): Promise<void> {
  readOnlyProof = null;
  if (!identityReadPool) return;
  await identityReadPool.end();
  identityReadPool = null;
}
