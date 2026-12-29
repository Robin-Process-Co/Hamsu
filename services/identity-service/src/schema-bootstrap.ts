import { readFileSync, existsSync, readdirSync } from "fs";
import { join } from "path";
import { query, withTransaction } from "./db";

/**
 * Development / Compose schema applicator for identity-service.
 *
 * Authoritative tracking table: `schema_bootstrap` (filename PRIMARY KEY).
 * SQL sources: `flyway/sql/V*__*.sql` (same files intended for stage/prod Flyway).
 *
 * Behavior:
 * - Runs on identity-service startup when DATABASE_URL is set.
 * - Skips files already recorded in `schema_bootstrap` (repeat-safe).
 * - Applies a file and records it in one transaction, so a file must not contain BEGIN, COMMIT or CONCURRENTLY.
 * - Does **not** write `flyway_schema_history`; a future Flyway CLI/container against a
 *   bootstrap-managed database is a separate transition and must be planned (baseline
 *   or repair) — not silently assumed compatible.
 */
export async function applyIdentitySchemaBootstrap(
  sqlDir: string = join(__dirname, "..", "flyway", "sql"),
): Promise<{ applied: string[]; skipped: string[] }> {
  if (!existsSync(sqlDir)) {
    return { applied: [], skipped: [] };
  }

  await query(`CREATE TABLE IF NOT EXISTS schema_bootstrap (
    filename TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL
  )`);

  // Prior bootstrap applied V1 without recording — detect and mark to avoid CREATE TABLE conflicts.
  const hasUserAccount = await query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = 'user_account'
     ) AS exists`,
  );
  if (hasUserAccount.rows[0]?.exists) {
    await query(
      `INSERT INTO schema_bootstrap (filename, applied_at)
       VALUES ('V1__identity_core.sql', NOW())
       ON CONFLICT (filename) DO NOTHING`,
    );
  }

  const files = listIdentityFlywaySqlFiles(sqlDir);

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const file of files) {
    const already = await query<{ filename: string }>(
      `SELECT filename FROM schema_bootstrap WHERE filename = $1`,
      [file],
    );
    if (already.rowCount > 0) {
      skipped.push(file);
      continue;
    }
    const sql = readFileSync(join(sqlDir, file), "utf8");
    // The file and its record together: a stop in between must not leave a file that is applied and unknown.
    await withTransaction(async (client) => {
      await client.query(sql);
      await client.query(`INSERT INTO schema_bootstrap (filename, applied_at) VALUES ($1, NOW())`, [file]);
    });
    applied.push(file);
  }

  return { applied, skipped };
}

/**
 * Flyway order: numeric version first (V9 before V10), then file name for files that share a
 * version (the historical V7 trio keeps its recorded lexical order).
 */
export function compareFlywaySqlFiles(a: string, b: string): number {
  const va = Number(/^V(\d+)__/i.exec(a)?.[1] ?? Number.MAX_SAFE_INTEGER);
  const vb = Number(/^V(\d+)__/i.exec(b)?.[1] ?? Number.MAX_SAFE_INTEGER);
  if (va !== vb) return va - vb;
  return a < b ? -1 : a > b ? 1 : 0;
}

export function listIdentityFlywaySqlFiles(
  sqlDir: string = join(__dirname, "..", "flyway", "sql"),
): string[] {
  if (!existsSync(sqlDir)) return [];
  return readdirSync(sqlDir)
    .filter((f) => /^V\d+__.*\.sql$/i.test(f))
    .sort(compareFlywaySqlFiles);
}
