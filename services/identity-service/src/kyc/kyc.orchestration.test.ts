/**
 * KYC orchestration against a disposable schema when DATABASE_URL is set.
 * Skips cleanly without DATABASE_URL so CI unit jobs without Postgres still pass.
 * Never logs national IDs, OTPs, or video bytes.
 */
import assert from "assert";
import { HttpException, HttpStatus } from "@nestjs/common";
import { v4 as uuidv4 } from "uuid";
import { query } from "../db";
import { resetIdentitySchemaForTests } from "../otp/otp-test-harness";
import { FinnotechClient } from "../finnotech/finnotech.client";
import { EligibilityService } from "./eligibility.service";
import { KycService } from "./kyc.service";
import { SessionService } from "../session.service";

function isHttp(err: unknown, status: number, code: string): boolean {
  if (!(err instanceof HttpException)) return false;
  if (err.getStatus() !== status) return false;
  const body = err.getResponse();
  if (typeof body === "object" && body && "code" in body) {
    return (body as { code: string }).code === code;
  }
  return false;
}

async function seedIranian(): Promise<{ userAccountId: string }> {
  const userAccountId = uuidv4();
  const now = new Date().toISOString();
  await query(
    `INSERT INTO user_account (
       user_account_id, account_category, email, email_verified_at, password_set_at, password_hash,
       registration_lifecycle, status, is_foreign, created_at, updated_at
     ) VALUES ($1,'iranian_individual',$2,$3,$3,'x','active_restricted','active',false,$3,$3)`,
    [userAccountId, `kyc-${userAccountId.slice(0, 8)}@example.test`, now],
  );
  await query(
    `INSERT INTO iranian_national_identity (user_account_id, national_id_number, created_at)
     VALUES ($1,'0012345670',$2)`,
    [userAccountId, now],
  );
  await query(
    `INSERT INTO mobile_contact (
       mobile_contact_id, user_account_id, e164_number, country_code, is_primary, recorded_at,
       ownership_match_status, usable_for_recovery
     ) VALUES ($1,$2,'+989121234567','98',TRUE,$3,'not_checked',FALSE)`,
    [uuidv4(), userAccountId, now],
  );
  return { userAccountId };
}

async function seedLegal(): Promise<{ userAccountId: string }> {
  const userAccountId = uuidv4();
  const orgId = uuidv4();
  const now = new Date().toISOString();
  await query(
    `INSERT INTO user_account (
       user_account_id, account_category, email, email_verified_at, password_set_at, password_hash,
       registration_lifecycle, status, is_foreign, created_at, updated_at
     ) VALUES ($1,'legal_entity_operator',$2,$3,$3,'x','active_restricted','active',false,$3,$3)`,
    [userAccountId, `legal-${userAccountId.slice(0, 8)}@example.test`, now],
  );
  await query(
    `INSERT INTO organization (
       organization_id, legal_name, country_of_incorporation, company_registration_info, created_at, updated_at
     ) VALUES ($1,'Synthetic Co','IR','REG-1',$2,$2)`,
    [orgId, now],
  );
  await query(
    `INSERT INTO organization_operator (
       user_account_id, organization_id, ceo_full_name, ceo_identity_info, created_at
     ) VALUES ($1,$2,'CEO','ID',$3)`,
    [userAccountId, orgId, now],
  );
  return { userAccountId };
}

async function main() {
  if (!process.env.DATABASE_URL) {
    console.log("kyc.orchestration.test.ts: SKIP (no DATABASE_URL)");
    return;
  }

  process.env.FINNOTECH_MODE = "mock";
  process.env.HAMSU_KYC_DEV_FIXTURES = "1";
  process.env.HAMSU_KYC_FORCE_VISUAL_AVAILABLE = "1";
  delete process.env.HAMSU_KYC_FORCE_VISUAL_UNAVAILABLE;

  await resetIdentitySchemaForTests();

  const kyc = new KycService(
    new FinnotechClient(),
    new EligibilityService(),
    new SessionService(),
  );

  const { userAccountId } = await seedIranian();

  // Incomplete verification blocks participation.
  let gate = await kyc.evaluateEligibility(userAccountId);
  assert.equal(gate.participationAllowed, false);
  assert.ok(gate.blockedReasons.some((r) => r.includes("CHECK_INCOMPLETE")));

  const ownership = await kyc.startOwnershipMatch(userAccountId);
  assert.equal(ownership.outcome, "matched");
  assert.equal(ownership.verificationMode, "mock");

  const smsStart = await kyc.startSmsAccess(userAccountId);
  assert.ok(smsStart.challengeId);
  assert.ok(smsStart.devMockCode);

  await kyc.completeSmsAccess(userAccountId, smsStart.challengeId, smsStart.devMockCode!);

  // D-120 unavailability does not reject identity.
  process.env.HAMSU_KYC_FORCE_VISUAL_UNAVAILABLE = "1";
  await assert.rejects(
    () =>
      kyc.submitVisualKyc(userAccountId, {
        birthDate: "1370-01-01",
        nationalCardSerial: "A1",
        videoBase64: Buffer.alloc(64, 3).toString("base64"),
        contentType: "video/webm",
      }),
    (err: unknown) =>
      isHttp(err, HttpStatus.SERVICE_UNAVAILABLE, "VISUAL_KYC_TEMPORARILY_UNAVAILABLE"),
  );
  delete process.env.HAMSU_KYC_FORCE_VISUAL_UNAVAILABLE;

  const visual = await kyc.submitVisualKyc(userAccountId, {
    birthDate: "1370-01-01",
    nationalCardSerial: "A1",
    videoBase64: Buffer.alloc(64, 3).toString("base64"),
    contentType: "video/webm",
  });
  assert.equal(visual.routedToHumanReview, true);

  gate = await kyc.evaluateEligibility(userAccountId);
  assert.equal(gate.participationAllowed, false);
  assert.ok(
    gate.blockedReasons.includes("VISUAL_KYC_UNDER_REVIEW") ||
      gate.blockedReasons.some((r) => r.includes("visual_kyc")),
  );

  // Distinct company evidence vs authority for legal entity.
  const legal = await seedLegal();
  const kyb = await kyc.startCompanyKyb(legal.userAccountId);
  assert.equal(kyb.companyInfoEvidenceOnly, true);
  const legalGate = await kyc.evaluateEligibility(legal.userAccountId);
  assert.equal(legalGate.participationAllowed, false);
  assert.ok(legalGate.requiredChecks.some((c) => c.purpose === "signing_authority" && !c.satisfied));
  assert.ok(legalGate.requiredChecks.some((c) => c.purpose === "company_info" && c.satisfied));

  console.log("kyc.orchestration.test.ts: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
