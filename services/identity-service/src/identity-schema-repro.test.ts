/**
 * Isolated identity schema reproducibility checks for schema_bootstrap.
 * Requires DATABASE_URL on a disposable database. Never prints secrets or personal data.
 */
import assert from "assert";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { getPool, query } from "./db";
import {
  applyIdentitySchemaBootstrap,
  listIdentityFlywaySqlFiles,
} from "./schema-bootstrap";

const SQL_DIR = join(__dirname, "..", "flyway", "sql");

async function resetPublicSchema(): Promise<void> {
  await query(`
    DROP SCHEMA public CASCADE;
    CREATE SCHEMA public;
    GRANT ALL ON SCHEMA public TO PUBLIC;
  `);
}

async function catalog(): Promise<string> {
  const { rows } = await query<{ line: string }>(
    `SELECT table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || COALESCE(column_default, '') AS line
     FROM information_schema.columns
     WHERE table_schema = 'public'
     ORDER BY table_name, ordinal_position`,
  );
  return rows.map((row) => row.line).join("\n");
}

async function seedSharedUpgradeFixture(): Promise<void> {
  const files = [
    "V1__identity_core.sql",
    "V2__auth_session_and_mobile_unique.sql",
    "V3__auth_challenge_otp_lifecycle.sql",
    "V4__support_verification_cases.sql",
    "V5__registration_email_delivery_attempt.sql",
    "V6__registration_email_delivery_status_check.sql",
    "V7__registration_password_continuation.sql",
    "V7__auth_session_token_ciphertext.sql",
    "V7__verification_checks_kyc_kyb.sql",
    "V8__verification_decision_audit.sql",
  ];
  await query(`CREATE TABLE IF NOT EXISTS schema_bootstrap (
    filename TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL
  )`);
  for (const file of files) {
    const sql = readFileSync(join(SQL_DIR, file), "utf8");
    await getPool().query(sql);
    await query(
      `INSERT INTO schema_bootstrap (filename, applied_at) VALUES ($1, NOW())`,
      [file],
    );
  }

  await query(
    `INSERT INTO registration_request (
      registration_request_id, account_category, payload, email, created_at, updated_at, email_verified_at
    ) VALUES (
      '11111111-1111-1111-1111-111111111111',
      'iranian_individual',
      '{}'::jsonb,
      'upgrade-fixture@example.test',
      NOW(), NOW(), NOW()
    )`,
  );
  await query(
    `INSERT INTO registration_password_continuation (
      continuation_id, registration_request_id, token_hash, expires_at, created_at, revoked_at
    ) VALUES (
      '22222222-2222-2222-2222-222222222222',
      '11111111-1111-1111-1111-111111111111',
      'fixture-hash',
      NOW() + INTERVAL '30 minutes',
      NOW(),
      NULL
    )`,
  );
  await query(
    `INSERT INTO user_account (
      user_account_id, account_category, email, email_verified_at, password_set_at, password_hash,
      registration_lifecycle, status, is_foreign, created_at, updated_at
    ) VALUES (
      '33333333-3333-3333-3333-333333333333',
      'iranian_individual',
      'session-fixture@example.test',
      NOW(), NOW(), 'fixture-password-hash',
      'active_restricted', 'active', FALSE, NOW(), NOW()
    )`,
  );
  await query(
    `INSERT INTO auth_session (
      session_id, user_account_id, created_at, last_activity_at, absolute_expires_at,
      revoked_at, revoke_reason, access_token_ciphertext, refresh_token_ciphertext,
      token_key_version, access_token_expires_at
    ) VALUES
    (
      '44444444-4444-4444-4444-444444444444',
      '33333333-3333-3333-3333-333333333333',
      NOW(), NOW(), NOW() + INTERVAL '12 hours',
      NULL, NULL, 'cipher-access-active', 'cipher-refresh-active', 'v1', NOW() + INTERVAL '15 minutes'
    ),
    (
      '55555555-5555-5555-5555-555555555555',
      '33333333-3333-3333-3333-333333333333',
      NOW(), NOW(), NOW() + INTERVAL '12 hours',
      NOW(), 'logout', 'cipher-access-revoked', 'cipher-refresh-revoked', 'v1', NOW() + INTERVAL '15 minutes'
    )`,
  );
  await query(
    `INSERT INTO verification_case (
      verification_case_id, party_type, party_id, user_account_id, case_kind, status, created_at, updated_at
    ) VALUES (
      '66666666-6666-6666-6666-666666666666',
      'natural_person',
      '33333333-3333-3333-3333-333333333333',
      '33333333-3333-3333-3333-333333333333',
      'iranian_kyc',
      'under_review',
      NOW(), NOW()
    )`,
  );
  await query(
    `INSERT INTO verification_check (
      verification_check_id, verification_case_id, check_purpose, result, recorded_at
    ) VALUES (
      '77777777-7777-7777-7777-777777777777',
      '66666666-6666-6666-6666-666666666666',
      'ownership_match',
      'under_review',
      NOW()
    )`,
  );
  // A passport from before its details were recorded (V17).
  await query(
    `INSERT INTO passport_document (passport_document_id, user_account_id, country_of_issuance, passport_number, is_current, created_at)
     VALUES ('88888888-8888-4888-8888-888888888888', '33333333-3333-3333-3333-333333333333', 'DE', 'FIXTURE1', TRUE, NOW())`,
  );
}

async function survivingCounts(): Promise<Record<string, string>> {
  const tables = [
    "registration_request",
    "registration_password_continuation",
    "auth_session",
    "verification_check",
    "passport_document",
  ];
  const out: Record<string, string> = {};
  for (const table of tables) {
    const { rows } = await query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM ${table}`);
    out[table] = rows[0].c;
  }
  return out;
}

async function run() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL required for identity-schema-repro.test.ts");
  }

  const discovered = listIdentityFlywaySqlFiles(SQL_DIR);
  assert.deepEqual(
    discovered.filter((name) => name.startsWith("V7__")),
    [
      "V7__auth_session_token_ciphertext.sql",
      "V7__registration_password_continuation.sql",
      "V7__verification_checks_kyc_kyb.sql",
    ],
  );
  assert.equal(discovered.includes("V8__verification_check.sql"), false);
  assert.deepEqual(listIdentityFlywaySqlFiles(join(SQL_DIR, "missing-dir")), []);

  await resetPublicSchema();
  const clean = await applyIdentitySchemaBootstrap(SQL_DIR);
  assert.deepEqual(clean.applied, discovered);
  const cleanCatalog = await catalog();

  const again = await applyIdentitySchemaBootstrap(SQL_DIR);
  assert.equal(again.applied.length, 0);
  assert.deepEqual(again.skipped, discovered);
  assert.equal(await catalog(), cleanCatalog);

  await resetPublicSchema();
  await seedSharedUpgradeFixture();
  const before = await survivingCounts();
  const upgrade = await applyIdentitySchemaBootstrap(SQL_DIR);
  // Historical filenames are already recorded; only forward migrations newer than the shared
  // fixture apply (V9 typed provider evidence, D-144 amendment; V10 structured legal-entity
  // registration, D-123 amendment; V11 single-use operator tokens, D-161; V12 trading party and V13 identity resolution, D-172; V14 undertaking and V15 representative identity, D-282; V16 fee debt, D-289; V17 passport details, D-209; V18 result confirmation, D-291; V19 and V20 identity documents and V21 foreign company, D-209; V22 party restriction, D-229; V23 append-only decision history; V24 changes of the undertaking, D-282; V25 record of disclosures, D-324; V26 legal texts and identity consent, D-347 and D-340; V27 passport notices, D-329; V28 approval mode and V29 approvals by one person, D-352; V30 drafts of legal texts, D-347; V31 questions to the provider and V32 identification inquiry, D-344; V33 privacy requests, D-350; V34 correction of the category, D-348; V35 incidents of the malware scanner, D-343), in numeric order.
  assert.deepEqual(
    upgrade.applied,
    ["V9__kyc_kyb_provider_evidence.sql", "V10__structured_legal_entity_registration.sql",
      "V11__operator_token_use.sql", "V12__trading_party.sql", "V13__identity_resolution.sql", "V14__undertaking.sql",
      "V15__representative_identity.sql", "V16__fee_debt.sql", "V17__passport_details.sql",
      "V18__result_confirmation.sql", "V19__identity_documents.sql",
      "V20__identity_document_receiving.sql", "V21__foreign_company.sql", "V22__party_restriction.sql",
      "V23__decision_audit_permanent.sql", "V24__undertaking_change.sql",
      "V25__party_disclosure.sql",
      "V26__legal_text_and_identity_consent.sql", "V27__passport_notice.sql",
      "V28__approval_mode.sql", "V29__sole_approval.sql",
      "V30__legal_document_draft.sql", "V31__provider_call_attempt.sql", "V32__identity_inquiry.sql", "V33__privacy_request.sql",
      "V34__category_correction.sql",
      "V35__malware_scan_incident.sql", "V36__evidence_policy_approval.sql",
      "V37__synthetic_test_account.sql", "V38__test_legal_text.sql", "V39__test_registration_end.sql",
      "V40__identity_test_window.sql"],
    "only newer forward migrations apply",
  );
  const after = await survivingCounts();
  assert.deepEqual(after, before);
  const { rows: underReview } = await query<{ result: string }>(
    `SELECT result FROM verification_check WHERE verification_check_id = '77777777-7777-7777-7777-777777777777'`,
  );
  assert.equal(underReview[0].result, "under_review");
  const passport = `FROM passport_document WHERE passport_document_id = '88888888-8888-4888-8888-888888888888'`;
  const { rows: earlier } = await query(
    `SELECT passport_number, is_current, legal_name, nationality_country_codes, birth_date, expires_on ${passport}`,
  );
  assert.deepEqual(earlier, [{
    passport_number: "FIXTURE1", is_current: true, legal_name: null, nationality_country_codes: null, birth_date: null, expires_on: null,
  }], "nothing is invented for an earlier passport");
  await query(`UPDATE passport_document SET is_current = FALSE, superseded_at = NOW() WHERE passport_number = 'FIXTURE1'`);
  await assert.rejects(query(`UPDATE passport_document SET legal_name = 'A PART' WHERE passport_number = 'FIXTURE1'`), /passport_document_details_check/);
  const upgradeCatalog = await catalog();
  assert.equal(upgradeCatalog, cleanCatalog, "clean install and upgraded shared schema must converge");

  const failDir = mkdtempSync(join(tmpdir(), "hamsu-schema-fail-"));
  mkdirSync(failDir, { recursive: true });
  writeFileSync(join(failDir, "V1__ok.sql"), "CREATE TABLE repro_ok (id INT PRIMARY KEY);");
  writeFileSync(join(failDir, "V2__bad.sql"), "CREATE TABLE repro_partial (id INT PRIMARY KEY); SELECT * FROM missing_repro_table;");
  await resetPublicSchema();
  await assert.rejects(() => applyIdentitySchemaBootstrap(failDir));
  const { rows: recorded } = await query<{ filename: string }>(
    `SELECT filename FROM schema_bootstrap ORDER BY filename`,
  );
  assert.deepEqual(recorded.map((row) => row.filename), ["V1__ok.sql"]);
  const { rows: partial } = await query<{ exists: boolean }>(
    `SELECT to_regclass('public.repro_partial') IS NOT NULL AS exists`,
  );
  writeFileSync(join(failDir, "V2__bad.sql"), "CREATE TABLE IF NOT EXISTS repro_partial (id INT PRIMARY KEY);");
  const recovered = await applyIdentitySchemaBootstrap(failDir);
  assert.deepEqual(recovered.applied, ["V2__bad.sql"]);
  const { rows: recoveredTable } = await query<{ exists: boolean }>(
    `SELECT to_regclass('public.repro_ok') IS NOT NULL AS exists`,
  );
  assert.equal(recoveredTable[0].exists, true);

  console.log(
    JSON.stringify({
      discovered,
      cleanApplied: clean.applied,
      upgradeSkipped: upgrade.skipped,
      surviving: after,
      partialTableAfterFailure: partial[0].exists,
    }),
  );
  console.log("identity-schema-repro.test.ts: ok");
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
