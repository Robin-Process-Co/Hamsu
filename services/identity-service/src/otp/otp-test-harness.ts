/**
 * Persistence harness for OTP lifecycle tests.
 * Requires DATABASE_URL. Never logs OTP plaintext or full destinations.
 */
import { readFileSync, existsSync } from "fs";
import { join } from "path";
import { getPool, query } from "../db";
import { hashOtp } from "../crypto";
import { challengeExpiresAt } from "./otp-policy";
import { v4 as uuidv4 } from "uuid";
import { listIdentityFlywaySqlFiles } from "../schema-bootstrap";

export async function resetIdentitySchemaForTests(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL required for OTP persistence tests");
  }
  await query(`
    DROP TABLE IF EXISTS schema_bootstrap CASCADE;
    DROP TABLE IF EXISTS fee_debt CASCADE;
    DROP TABLE IF EXISTS fee_debt_sync CASCADE;
    DROP TABLE IF EXISTS result_confirmation_evidence CASCADE;
    DROP TABLE IF EXISTS result_confirmation_request CASCADE;
    DROP TABLE IF EXISTS result_confirmation CASCADE;
    DROP TABLE IF EXISTS legal_document_event CASCADE;
    DROP TABLE IF EXISTS legal_document_revision CASCADE;
    DROP TABLE IF EXISTS legal_document_draft CASCADE;
    DROP FUNCTION IF EXISTS legal_document_second_person() CASCADE;
    DROP TABLE IF EXISTS malware_scan_incident CASCADE;
    DROP TABLE IF EXISTS account_category_change CASCADE;
    DROP TABLE IF EXISTS category_correction_event CASCADE;
    DROP TABLE IF EXISTS category_correction_request CASCADE;
    DROP TABLE IF EXISTS privacy_request_event CASCADE;
    DROP TABLE IF EXISTS privacy_request CASCADE;
    DROP TABLE IF EXISTS provider_call_attempt CASCADE;
    DROP TABLE IF EXISTS identity_inquiry_result CASCADE;
    DROP TABLE IF EXISTS passport_notice CASCADE;
    DROP TABLE IF EXISTS identity_consent_acceptance CASCADE;
    DROP TABLE IF EXISTS identity_consent_version CASCADE;
    DROP TABLE IF EXISTS test_registration_end CASCADE;
    DROP TABLE IF EXISTS test_legal_text_acceptance CASCADE;
    DROP TABLE IF EXISTS test_legal_text_version CASCADE;
    DROP TABLE IF EXISTS legal_text_acceptance CASCADE;
    DROP TABLE IF EXISTS legal_text_version CASCADE;
    DROP TABLE IF EXISTS undertaking_acceptance CASCADE;
    DROP TABLE IF EXISTS undertaking_acceptance_request CASCADE;
    DROP TABLE IF EXISTS approval_mode_change CASCADE;
    DROP TABLE IF EXISTS identity_test_window CASCADE;
    DROP FUNCTION IF EXISTS identity_test_window_guard CASCADE;
    DROP TABLE IF EXISTS synthetic_test_account CASCADE;
    DROP FUNCTION IF EXISTS synthetic_test_account_guard CASCADE;
    DROP TABLE IF EXISTS undertaking_due_notice CASCADE;
    DROP TABLE IF EXISTS party_disclosure_access CASCADE;
    DROP TABLE IF EXISTS undertaking_version CASCADE;
    DROP FUNCTION IF EXISTS undertaking_record_is_permanent CASCADE;
    DROP TABLE IF EXISTS party_restriction_revision CASCADE;
    DROP TABLE IF EXISTS trading_party_mapping CASCADE;
    DROP TABLE IF EXISTS identity_resolution_decision CASCADE;
    DROP TABLE IF EXISTS identity_resolution_proposal CASCADE;
    DROP TABLE IF EXISTS identity_resolution_case CASCADE;
    DROP TABLE IF EXISTS trading_party_identifier CASCADE;
    DROP TABLE IF EXISTS identity_evidence_rule CASCADE;
    DROP TABLE IF EXISTS identity_policy_version CASCADE;
    DROP TABLE IF EXISTS trading_party CASCADE;
    DROP FUNCTION IF EXISTS trading_party_is_immutable CASCADE;
    DROP FUNCTION IF EXISTS trading_party_link_is_permanent CASCADE;
    DROP FUNCTION IF EXISTS trading_party_mapping_guard CASCADE;
    DROP FUNCTION IF EXISTS trading_party_identifier_follows_policy CASCADE;
    DROP FUNCTION IF EXISTS identity_policy_guard CASCADE;
    DROP FUNCTION IF EXISTS identity_evidence_rule_guard CASCADE;
    DROP FUNCTION IF EXISTS identity_evidence_shape_ok CASCADE;
    DROP FUNCTION IF EXISTS iranian_identity_of_party_is_permanent CASCADE;
    DROP TABLE IF EXISTS operator_token_use CASCADE;
    DROP TABLE IF EXISTS registration_email_delivery_attempt CASCADE;
    DROP TABLE IF EXISTS registration_password_continuation CASCADE;
    DROP TABLE IF EXISTS verification_decision_audit CASCADE;
    DROP TABLE IF EXISTS verification_document CASCADE;
    DROP TABLE IF EXISTS verification_check CASCADE;
    DROP TABLE IF EXISTS representative_authority CASCADE;
    DROP TABLE IF EXISTS organization_ceo_link CASCADE;
    DROP TABLE IF EXISTS organization_membership CASCADE;
    DROP TABLE IF EXISTS passport_document CASCADE;
    DROP TABLE IF EXISTS foreign_company_submission CASCADE;
    DROP TABLE IF EXISTS incomplete_registration_deactivation CASCADE;
    DROP TABLE IF EXISTS support_decision CASCADE;
    DROP TABLE IF EXISTS verification_case CASCADE;
    DROP TABLE IF EXISTS support_ticket CASCADE;
    DROP TABLE IF EXISTS auth_challenge CASCADE;
    DROP TABLE IF EXISTS auth_session CASCADE;
    DROP TABLE IF EXISTS auth_method_setting CASCADE;
    DROP TABLE IF EXISTS terms_acceptance CASCADE;
    DROP TABLE IF EXISTS organization_operator CASCADE;
    DROP TABLE IF EXISTS organization CASCADE;
    DROP TABLE IF EXISTS mobile_contact CASCADE;
    DROP TABLE IF EXISTS iranian_national_identity CASCADE;
    DROP TABLE IF EXISTS registration_request CASCADE;
    DROP TABLE IF EXISTS user_account CASCADE;
    DROP TABLE IF EXISTS outbox_message CASCADE;
  `);

  const sqlDir = join(__dirname, "..", "..", "flyway", "sql");
  if (!existsSync(sqlDir)) {
    throw new Error(`flyway sql dir missing: ${sqlDir}`);
  }
  await query(`CREATE TABLE IF NOT EXISTS schema_bootstrap (
    filename TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL
  )`);
  // Numeric Flyway order: V10 after V9, never lexical (where V10 would precede V2).
  const files = listIdentityFlywaySqlFiles(sqlDir);
  for (const file of files) {
    const sql = readFileSync(join(sqlDir, file), "utf8");
    await getPool().query(sql);
    await query(`INSERT INTO schema_bootstrap (filename, applied_at) VALUES ($1, NOW())`, [
      file,
    ]);
  }
}

export async function seedRegistrationRequest(emailLocalPart: string): Promise<{
  registrationRequestId: string;
}> {
  const registrationRequestId = uuidv4();
  // Use synthetic local-part only in DB; avoid logging full address in tests.
  const email = `${emailLocalPart}@example.test`;
  const now = new Date().toISOString();
  await query(
    `INSERT INTO registration_request (
      registration_request_id, account_category, payload, email, created_at, updated_at
    ) VALUES ($1,'iranian_individual','{}'::jsonb,$2,$3,$3)`,
    [registrationRequestId, email, now],
  );
  return { registrationRequestId };
}

export async function seedUserAccount(emailLocalPart: string): Promise<{
  userAccountId: string;
}> {
  const userAccountId = uuidv4();
  const email = `${emailLocalPart}@example.test`;
  const now = new Date().toISOString();
  await query(
    `INSERT INTO user_account (
      user_account_id, account_category, email, email_verified_at, password_set_at, password_hash,
      registration_lifecycle, status, is_foreign, created_at, updated_at
    ) VALUES ($1,'iranian_individual',$2,$3,$3,'x','active_restricted','active',false,$3,$3)`,
    [userAccountId, email, now],
  );
  return { userAccountId };
}

/** Insert an open challenge with a known code hash for verification tests. */
export async function insertOpenChallengeFixture(input: {
  purpose: string;
  userAccountId?: string | null;
  registrationRequestId?: string | null;
  plaintextCode: string;
  issuedAt?: Date;
  expiresAt?: Date;
  attemptCount?: number;
  restrictedUntil?: Date | null;
  status?: string;
}): Promise<{ challengeId: string }> {
  const challengeId = uuidv4();
  const issuedAt = input.issuedAt ?? new Date();
  const expiresAt = input.expiresAt ?? challengeExpiresAt(issuedAt);
  await query(
    `INSERT INTO auth_challenge (
      challenge_id, purpose, user_account_id, registration_request_id, destination_hint,
      code_hash, expires_at, created_at, status, attempt_count, send_count, restricted_until
    ) VALUES ($1,$2,$3,$4,NULL,$5,$6,$7,$8,$9,1,$10)`,
    [
      challengeId,
      input.purpose,
      input.userAccountId ?? null,
      input.registrationRequestId ?? null,
      hashOtp(input.plaintextCode),
      expiresAt.toISOString(),
      issuedAt.toISOString(),
      input.status ?? "open",
      input.attemptCount ?? 0,
      input.restrictedUntil ? input.restrictedUntil.toISOString() : null,
    ],
  );
  return { challengeId };
}

export async function closePool(): Promise<void> {
  await getPool().end();
}
