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
  assert.deepEqual(files.slice(-32), [
    "V9__kyc_kyb_provider_evidence.sql", "V10__structured_legal_entity_registration.sql", "V11__operator_token_use.sql",
    "V12__trading_party.sql", "V13__identity_resolution.sql", "V14__undertaking.sql",
    "V15__representative_identity.sql", "V16__fee_debt.sql", "V17__passport_details.sql",
    "V18__result_confirmation.sql", "V19__identity_documents.sql", "V20__identity_document_receiving.sql",
    "V21__foreign_company.sql", "V22__party_restriction.sql", "V23__decision_audit_permanent.sql",
    "V24__undertaking_change.sql", "V25__party_disclosure.sql",
    "V26__legal_text_and_identity_consent.sql", "V27__passport_notice.sql", "V28__approval_mode.sql", "V29__sole_approval.sql",
    "V30__legal_document_draft.sql", "V31__provider_call_attempt.sql", "V32__identity_inquiry.sql", "V33__privacy_request.sql",
    "V34__category_correction.sql",
    "V35__malware_scan_incident.sql", "V36__evidence_policy_approval.sql",
    "V37__synthetic_test_account.sql", "V38__test_legal_text.sql", "V39__test_registration_end.sql",
    "V40__identity_test_window.sql",
  ]);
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

  // --- V10 structured legal-entity registration: upgrade of a V9 database keeps legacy rows
  // verbatim, new rows are structured, and neither shape can be stored empty.
  const v9Dir = mkdtempSync(join(tmpdir(), "identity-sql-v9-"));
  for (const f of files.filter((name) => !name.startsWith("V10__") && !name.startsWith("V11__"))) {
    copyFileSync(join(__dirname, "..", "flyway", "sql", f), join(v9Dir, f));
  }
  await query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO PUBLIC;`);
  await applyIdentitySchemaBootstrap(v9Dir);
  rmSync(v9Dir, { recursive: true, force: true });
  const legacyUser = "00000000-0000-4000-8000-00000000a001";
  const legacyOrg = "00000000-0000-4000-8000-00000000b001";
  await query(
    `INSERT INTO user_account (user_account_id, account_category, email, registration_lifecycle, status, created_at, updated_at)
     VALUES ($1, 'legal_entity_operator', 'legacy-org@example.test', 'active_restricted', 'active', NOW(), NOW())`,
    [legacyUser],
  );
  await query(
    `INSERT INTO organization (organization_id, legal_name, country_of_incorporation, company_registration_info, created_at, updated_at)
     VALUES ($1, 'Synthetic Legacy Co', 'IR', 'Reg 123 / Tehran — free text', NOW(), NOW())`,
    [legacyOrg],
  );
  await query(
    `INSERT INTO organization_operator (user_account_id, organization_id, ceo_full_name, ceo_identity_info, created_at)
     VALUES ($1, $2, 'Synthetic CEO', 'free text identity', NOW())`,
    [legacyUser, legacyOrg],
  );
  const upgradeV10 = await applyIdentitySchemaBootstrap();
  assert.deepEqual(upgradeV10.applied, ["V10__structured_legal_entity_registration.sql", "V11__operator_token_use.sql"]);
  const { rows: legacyRows } = await query<{
    company_registration_info: string; registration_data_format: string; company_type: string | null;
    registration_number: string | null; ceo_identity_info: string; ceo_first_name: string | null;
  }>(
    `SELECT o.company_registration_info, o.registration_data_format, o.company_type, o.registration_number,
            op.ceo_identity_info, op.ceo_first_name
     FROM organization o JOIN organization_operator op USING (organization_id) WHERE o.organization_id = $1`,
    [legacyOrg],
  );
  assert.deepEqual(legacyRows[0], {
    company_registration_info: "Reg 123 / Tehran — free text",
    registration_data_format: "legacy_text",
    company_type: null,
    registration_number: null,
    ceo_identity_info: "free text identity",
    ceo_first_name: null,
  }, "legacy text is preserved and never parsed into structured columns");
  await query(
    `INSERT INTO organization (organization_id, legal_name, country_of_incorporation, registration_data_format,
       company_type, registration_number, registration_date, created_at, updated_at)
     VALUES ('00000000-0000-4000-8000-00000000b002', 'Synthetic Structured Co', 'AE', 'structured',
       'other', 'CN-1', '2019-03-01', NOW(), NOW())`,
  );
  await assert.rejects(
    query(
      `INSERT INTO organization (organization_id, legal_name, country_of_incorporation, registration_data_format, created_at, updated_at)
       VALUES ('00000000-0000-4000-8000-00000000b003', 'Empty', 'IR', 'structured', NOW(), NOW())`,
    ),
    /organization_registration_data_present_check/,
  );
  await assert.rejects(
    query(
      `INSERT INTO organization (organization_id, legal_name, country_of_incorporation, created_at, updated_at)
       VALUES ('00000000-0000-4000-8000-00000000b004', 'Empty legacy', 'IR', NOW(), NOW())`,
    ),
    /organization_registration_data_present_check/,
  );
  const structuredUser = "00000000-0000-4000-8000-00000000a002";
  await query(
    `INSERT INTO user_account (user_account_id, account_category, email, registration_lifecycle, status, created_at, updated_at)
     VALUES ($1, 'legal_entity_operator', 'structured-org@example.test', 'active_restricted', 'active', NOW(), NOW())`,
    [structuredUser],
  );
  await assert.rejects(
    query(
      `INSERT INTO organization_operator (user_account_id, organization_id, ceo_full_name, created_at)
       VALUES ($1, '00000000-0000-4000-8000-00000000b002', 'Nobody', NOW())`,
      [structuredUser],
    ),
    /organization_operator_ceo_data_present_check/,
  );
  await query(
    `INSERT INTO organization_operator (user_account_id, organization_id, ceo_full_name, ceo_first_name,
       ceo_last_name, ceo_nationality_country_code, created_at)
     VALUES ($1, '00000000-0000-4000-8000-00000000b002', 'Sara Example', 'Sara', 'Example', 'DE', NOW())`,
    [structuredUser],
  );
  assert.equal((await applyIdentitySchemaBootstrap()).applied.length, 0, "V10 is skipped on restart");

  // --- Later migrations: numeric ordering, a failure leaves nothing applied or recorded,
  // and the corrected file then applies once.
  const dir = mkdtempSync(join(tmpdir(), "identity-sql-"));
  for (const f of files) copyFileSync(join(__dirname, "..", "flyway", "sql", f), join(dir, f));
  writeFileSync(
    join(dir, "V99__synthetic_later.sql"),
    "ALTER TABLE organization ADD COLUMN synthetic_probe TEXT;\nALTER TABLE organization ADD COLUMN no_such_type_probe NOT_A_TYPE;\n",
  );
  await assert.rejects(applyIdentitySchemaBootstrap(dir));
  const { rows: probe } = await query<{ exists: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM information_schema.columns
       WHERE table_name = 'organization' AND column_name = 'synthetic_probe') AS exists`,
  );
  assert.equal(probe[0].exists, false, "a failed migration file leaves no partial change");
  const { rows: notRecorded } = await query(`SELECT 1 FROM schema_bootstrap WHERE filename = 'V99__synthetic_later.sql'`);
  assert.equal(notRecorded.length, 0);
  // The file itself is right, and its record cannot be written: as if the service had stopped in between.
  writeFileSync(join(dir, "V99__synthetic_later.sql"), "ALTER TABLE organization ADD COLUMN synthetic_probe TEXT;\n");
  await query(`ALTER TABLE schema_bootstrap ADD CONSTRAINT no_record CHECK (filename <> 'V99__synthetic_later.sql')`);
  await assert.rejects(applyIdentitySchemaBootstrap(dir), /no_record/);
  await query(`ALTER TABLE schema_bootstrap DROP CONSTRAINT no_record`);
  assert.deepEqual((await applyIdentitySchemaBootstrap(dir)).applied, ["V99__synthetic_later.sql"], "it can be repeated");
  await query(`DELETE FROM schema_bootstrap WHERE filename = 'V99__synthetic_later.sql'`);
  writeFileSync(
    join(dir, "V99__synthetic_later.sql"),
    "ALTER TABLE organization ADD COLUMN IF NOT EXISTS synthetic_probe TEXT;\n",
  );
  assert.deepEqual((await applyIdentitySchemaBootstrap(dir)).applied, ["V99__synthetic_later.sql"]);
  await query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO PUBLIC;`);
  const freshLater = await applyIdentitySchemaBootstrap(dir);
  assert.deepEqual(freshLater.applied, [...files, "V99__synthetic_later.sql"]);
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
