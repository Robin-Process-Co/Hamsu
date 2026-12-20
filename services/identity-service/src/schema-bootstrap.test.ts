/**
 * Identity schema_bootstrap lifecycle (dev Compose applicator).
 * Requires DATABASE_URL pointing at an empty disposable database.
 */
import assert from "assert";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { getPool, query } from "./db";
import {
  applyIdentitySchemaBootstrap,
  compareFlywaySqlFiles,
  listIdentityFlywaySqlFiles,
} from "./schema-bootstrap";

async function run() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL required for schema-bootstrap.test.ts");
  }

  const files = listIdentityFlywaySqlFiles();
  assert.ok(files.includes("V5__registration_email_delivery_attempt.sql"));
  assert.ok(files.includes("V6__registration_email_delivery_status_check.sql"));
  assert.ok(files.includes("V7__auth_session_token_ciphertext.sql"));
  assert.ok(files.includes("V7__registration_password_continuation.sql"));
  assert.ok(files.includes("V7__verification_checks_kyc_kyb.sql"));
  assert.ok(files.includes("V8__verification_decision_audit.sql"));
  assert.equal(files.includes("V8__verification_check.sql"), false);
  assert.deepEqual(files, [...files].sort(compareFlywaySqlFiles));
  assert.equal(files[files.length - 1], "V9__kyc_kyb_provider_evidence.sql");
  // Ordering beyond V9: numeric, not lexical; same-version files keep name order.
  assert.deepEqual(
    ["V10__next.sql", "V9__kyc.sql", "V7__b.sql", "V100__later.sql", "V7__a.sql", "V2__x.sql"].sort(compareFlywaySqlFiles),
    ["V2__x.sql", "V7__a.sql", "V7__b.sql", "V9__kyc.sql", "V10__next.sql", "V100__later.sql"],
  );
  const versions = files.map((name) => name.split("__")[0]);
  assert.equal(versions.filter((version) => version === "V7").length, 3);
  assert.equal(new Set(files).size, files.length);

  // --- Fresh database ---
  await query(`
    DROP SCHEMA public CASCADE;
    CREATE SCHEMA public;
    GRANT ALL ON SCHEMA public TO PUBLIC;
  `);

  const fresh = await applyIdentitySchemaBootstrap();
  assert.deepEqual(fresh.applied, files);
  assert.equal(fresh.skipped.length, 0);

  const { rows: boot1 } = await query<{ c: string }>(
    `SELECT COUNT(*)::text AS c FROM schema_bootstrap`,
  );
  assert.equal(Number(boot1[0].c), files.length);

  const { rows: tableCheck } = await query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.tables
       WHERE table_name = 'registration_email_delivery_attempt'
     ) AS exists`,
  );
  assert.equal(tableCheck[0].exists, true);

  const { rows: continuation } = await query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.tables
       WHERE table_name = 'registration_password_continuation'
     ) AS exists`,
  );
  assert.equal(continuation[0].exists, true);

  const { rows: ciphertext } = await query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_name = 'auth_session' AND column_name = 'access_token_ciphertext'
     ) AS exists`,
  );
  assert.equal(ciphertext[0].exists, true);

  const { rows: underReview } = await query<{ ok: boolean }>(
    `SELECT pg_get_constraintdef(oid) LIKE '%under_review%' AS ok
     FROM pg_constraint
     WHERE conrelid = 'verification_check'::regclass AND contype = 'c'`,
  );
  assert.equal(underReview.some((row) => row.ok), true);

  // --- Restart / repeated bootstrap (already upgraded) ---
  const restart = await applyIdentitySchemaBootstrap();
  assert.equal(restart.applied.length, 0);
  assert.deepEqual(restart.skipped, files);

  // --- Upgrade path: DB stopped before V5/V6 ---
  await query(`
    DROP SCHEMA public CASCADE;
    CREATE SCHEMA public;
    GRANT ALL ON SCHEMA public TO PUBLIC;
  `);
  // Apply only through V4 by temporarily renaming is awkward; simulate by applying
  // all then deleting V5/V6 bootstrap rows + objects, then re-applying.
  const base = await applyIdentitySchemaBootstrap();
  assert.ok(base.applied.length > 0);

  await query(`DELETE FROM schema_bootstrap WHERE filename LIKE 'V5__%' OR filename LIKE 'V6__%'`);
  await query(`DROP TABLE IF EXISTS registration_email_delivery_attempt CASCADE`);

  const upgrade = await applyIdentitySchemaBootstrap();
  assert.ok(upgrade.applied.includes("V5__registration_email_delivery_attempt.sql"));
  assert.ok(upgrade.applied.includes("V6__registration_email_delivery_status_check.sql"));

  // Idempotent SQL: re-run V6 file content would be skipped via bootstrap; force-skip check:
  const again = await applyIdentitySchemaBootstrap();
  assert.equal(again.applied.length, 0);

  // --- Beyond V9: a future V10 that depends on a V9 table applies after V9, on a fresh schema
  // and as an upgrade of a V9 database, and is then skipped on restart.
  const dir = mkdtempSync(join(tmpdir(), "identity-sql-"));
  for (const f of files) copyFileSync(join(__dirname, "..", "flyway", "sql", f), join(dir, f));
  writeFileSync(
    join(dir, "V10__synthetic_after_v9.sql"),
    "ALTER TABLE visual_kyc_result ADD COLUMN IF NOT EXISTS synthetic_ordering_probe TEXT;\n",
  );
  await query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO PUBLIC;`);
  const freshTen = await applyIdentitySchemaBootstrap(dir);
  assert.deepEqual(freshTen.applied, [...files, "V10__synthetic_after_v9.sql"]);
  await query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO PUBLIC;`);
  await applyIdentitySchemaBootstrap();
  const upgradeTen = await applyIdentitySchemaBootstrap(dir);
  assert.deepEqual(upgradeTen.applied, ["V10__synthetic_after_v9.sql"]);
  assert.equal((await applyIdentitySchemaBootstrap(dir)).applied.length, 0);
  rmSync(dir, { recursive: true, force: true });

  // flyway_schema_history is intentionally absent in the supported Compose path
  const { rows: flyway } = await query<{ exists: boolean }>(
    `SELECT to_regclass('public.flyway_schema_history') IS NOT NULL AS exists`,
  );
  assert.equal(flyway[0].exists, false);

  console.log("schema-bootstrap.test.ts: ok");
  await getPool().end();
}

run().catch(async (err) => {
  console.error(err);
  try {
    await getPool().end();
  } catch {
    /* ignore */
  }
  process.exit(1);
});
