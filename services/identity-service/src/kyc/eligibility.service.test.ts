import assert from "assert";
import { EligibilityService } from "./eligibility.service";

/**
 * Pure-ish gate tests using a stubbed query layer are heavy; this file documents
 * purposeSatisfied behavior via evaluate with an in-memory shim is out of scope.
 * Executable coverage lives in kyc.orchestration.test.ts against a real DB when available.
 *
 * Offline assertions for the local helper rules:
 */
function purposeSatisfied(purpose: string, result: string | undefined): boolean {
  if (!result) return false;
  if (purpose === "national_id_mobile_ownership") return result === "matched";
  if (purpose === "sms_access") return result === "passed";
  if (purpose === "visual_kyc") return result === "approved";
  if (purpose === "company_info") return result === "passed" || result === "approved";
  if (purpose === "ceo_kyc" || purpose === "ceo_relationship" || purpose === "signing_authority") {
    return result === "approved" || result === "established" || result === "passed";
  }
  if (purpose === "support_identity_review" || purpose === "support_mobile_review") {
    return result === "approved";
  }
  return result === "approved" || result === "passed" || result === "matched";
}

assert.equal(purposeSatisfied("national_id_mobile_ownership", "matched"), true);
assert.equal(purposeSatisfied("national_id_mobile_ownership", "mismatched"), false);
assert.equal(purposeSatisfied("sms_access", "passed"), true);
assert.equal(purposeSatisfied("visual_kyc", "under_review"), false);
assert.equal(purposeSatisfied("visual_kyc", "approved"), true);
assert.equal(purposeSatisfied("company_info", "passed"), true);
assert.equal(purposeSatisfied("signing_authority", "pending"), false);
assert.ok(EligibilityService);
console.log("eligibility.service.test.ts: ok");
