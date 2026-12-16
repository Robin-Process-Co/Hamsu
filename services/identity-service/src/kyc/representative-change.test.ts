/**
 * Representative-change lifecycle (kyc-eligibility.md §6).
 * Skips without DATABASE_URL. Does not log document object keys.
 */
import assert from "assert";
import { v4 as uuidv4 } from "uuid";
import { query } from "../db";
import { resetIdentitySchemaForTests, closePool } from "../otp/otp-test-harness";
import { FinnotechClient } from "../finnotech/finnotech.client";
import { EligibilityService } from "./eligibility.service";
import { KycService } from "./kyc.service";
import { SessionService } from "../session.service";
import { SupportService } from "../support.service";

async function seedUser(label: string): Promise<string> {
  const id = uuidv4();
  const now = new Date().toISOString();
  await query(
    `INSERT INTO user_account (
       user_account_id, account_category, email, email_verified_at, password_set_at, password_hash,
       registration_lifecycle, status, is_foreign, created_at, updated_at
     ) VALUES ($1,'legal_entity_operator',$2,$3,$3,'x','active_restricted','active',false,$3,$3)`,
    [id, `${label}-${id.slice(0, 8)}@example.test`, now],
  );
  return id;
}

async function main() {
  if (!process.env.DATABASE_URL) {
    console.log("representative-change.test.ts: SKIP (no DATABASE_URL)");
    return;
  }
  await resetIdentitySchemaForTests();
  const orgId = uuidv4();
  const now = new Date().toISOString();
  const currentId = await seedUser("current");
  const proposedId = await seedUser("proposed");
  await query(
    `INSERT INTO organization (
       organization_id, legal_name, country_of_incorporation, company_registration_info, created_at, updated_at
     ) VALUES ($1,'Synthetic Co','IR','REG-1',$2,$2)`,
    [orgId, now],
  );
  const activeAuthorityId = uuidv4();
  await query(
    `INSERT INTO representative_authority (
       representative_authority_id, organization_id, user_account_id, status,
       is_active_v1, signing_authority_status, created_at, updated_at
     ) VALUES ($1,$2,$3,'active',TRUE,'established',$4,$4)`,
    [activeAuthorityId, orgId, currentId, now],
  );

  const kyc = new KycService(new FinnotechClient(), new EligibilityService(), new SessionService());
  const submitted = await kyc.submitRepresentativeChange(currentId, {
    organizationId: orgId,
    proposedUserAccountId: proposedId,
    documents: [{ documentCode: "opaque-ref", objectKey: "synthetic/object-ref" }],
  });

  const queued = await query<{ case_kind: string; status: string; party_id: string }>(
    `SELECT case_kind, status, party_id FROM verification_case WHERE verification_case_id = $1`,
    [submitted.verificationCaseId],
  );
  assert.equal(queued.rows[0]?.case_kind, "representative_change");
  assert.equal(queued.rows[0]?.status, "under_review");
  assert.equal(queued.rows[0]?.party_id, submitted.representativeAuthorityId);

  const stillActive = await query<{ is_active_v1: boolean }>(
    `SELECT is_active_v1 FROM representative_authority WHERE representative_authority_id = $1`,
    [activeAuthorityId],
  );
  assert.equal(stillActive.rows[0]?.is_active_v1, true);

  const support = new SupportService(new EligibilityService());
  const decided = await support.decideVerificationCase(
    { actorId: "sa-1", roles: ["super_admin"], permissions: ["kyc:decide"] },
    {
      verificationCaseId: submitted.verificationCaseId,
      outcome: "approved",
      reason: "replacement approved",
    },
  );
  assert.equal(decided.outcome, "approved");

  const after = await query<{ representative_authority_id: string; status: string; is_active_v1: boolean }>(
    `SELECT representative_authority_id, status, is_active_v1
     FROM representative_authority WHERE organization_id = $1`,
    [orgId],
  );
  const previous = after.rows.find((r) => r.representative_authority_id === activeAuthorityId);
  const next = after.rows.find((r) => r.representative_authority_id === submitted.representativeAuthorityId);
  assert.equal(previous?.status, "superseded");
  assert.equal(previous?.is_active_v1, false);
  assert.equal(next?.status, "active");
  assert.equal(next?.is_active_v1, true);

  const caseRow = await query<{ status: string }>(
    `SELECT status FROM verification_case WHERE verification_case_id = $1`,
    [submitted.verificationCaseId],
  );
  assert.equal(caseRow.rows[0]?.status, "approved");

  const audit = await query<{ reason: string }>(
    `SELECT reason FROM verification_decision_audit WHERE verification_case_id = $1`,
    [submitted.verificationCaseId],
  );
  assert.equal(audit.rows[0]?.reason, "replacement approved");
  assert.equal(JSON.stringify(audit.rows).includes("synthetic/object-ref"), false);

  await closePool();
  console.log("representative-change.test.ts: ok");
}

main().catch(async (err) => {
  console.error(err);
  try {
    await closePool();
  } catch {
    /* pool may be unopened */
  }
  process.exit(1);
});
