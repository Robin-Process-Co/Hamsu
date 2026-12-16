import { Injectable } from "@nestjs/common";
import { query } from "../db";

export type EligibilityGateResult = {
  participationAllowed: boolean;
  blockedReasons: string[];
  requiredChecks: Array<{ purpose: string; status: string; satisfied: boolean }>;
};

const IRANIAN_REQUIRED = [
  "national_id_mobile_ownership",
  "sms_access",
  "visual_kyc",
] as const;

const NON_IRANIAN_REQUIRED = [
  "support_identity_review",
  "support_mobile_review",
] as const;

const LEGAL_REQUIRED = [
  "ceo_kyc",
  "company_info",
  "ceo_relationship",
  "signing_authority",
] as const;

function purposeSatisfied(purpose: string, result: string | undefined): boolean {
  if (!result) return false;
  if (purpose === "national_id_mobile_ownership") return result === "matched";
  if (purpose === "sms_access") return result === "passed";
  if (purpose === "visual_kyc") return result === "approved";
  if (purpose === "company_info") {
    // Evidence recorded is not authority; still required as KYB evidence step.
    return result === "passed" || result === "approved";
  }
  if (purpose === "ceo_kyc" || purpose === "ceo_relationship" || purpose === "signing_authority") {
    return result === "approved" || result === "established" || result === "passed";
  }
  if (purpose === "support_identity_review" || purpose === "support_mobile_review") {
    return result === "approved";
  }
  return result === "approved" || result === "passed" || result === "matched";
}

/**
 * Server-side participation gate (kyc-eligibility.md).
 * Limited dashboard / email verification alone never entitles offer submission.
 */
@Injectable()
export class EligibilityService {
  async evaluate(userAccountId: string): Promise<EligibilityGateResult> {
    const account = await query<{ account_category: string; registration_lifecycle: string }>(
      `SELECT account_category, registration_lifecycle FROM user_account WHERE user_account_id = $1`,
      [userAccountId],
    );
    const row = account.rows[0];
    if (!row) {
      return {
        participationAllowed: false,
        blockedReasons: ["ACCOUNT_NOT_FOUND"],
        requiredChecks: [],
      };
    }

    const blockedReasons: string[] = [];
    if (row.registration_lifecycle !== "active_restricted" && row.registration_lifecycle !== "active") {
      blockedReasons.push("REGISTRATION_INCOMPLETE");
    }

    const required =
      row.account_category === "iranian_individual"
        ? [...IRANIAN_REQUIRED]
        : row.account_category === "non_iranian_individual"
          ? [...NON_IRANIAN_REQUIRED]
          : [...LEGAL_REQUIRED];

    const checks = await query<{ check_purpose: string; result: string }>(
      `SELECT vc.check_purpose, vc.result
       FROM verification_check vc
       INNER JOIN verification_case c ON c.verification_case_id = vc.verification_case_id
       WHERE c.user_account_id = $1
       ORDER BY vc.recorded_at DESC`,
      [userAccountId],
    );

    const latestByPurpose = new Map<string, string>();
    for (const c of checks.rows) {
      if (!latestByPurpose.has(c.check_purpose)) {
        latestByPurpose.set(c.check_purpose, c.result);
      }
    }

    const requiredChecks = required.map((purpose) => {
      const status = latestByPurpose.get(purpose) || "not_started";
      const satisfied = purposeSatisfied(purpose, latestByPurpose.get(purpose));
      if (!satisfied) blockedReasons.push(`CHECK_INCOMPLETE:${purpose}`);
      return { purpose, status, satisfied };
    });

    // Visual KYC under human review blocks participation (D-119).
    if (latestByPurpose.get("visual_kyc") === "under_review") {
      if (!blockedReasons.includes("CHECK_INCOMPLETE:visual_kyc")) {
        blockedReasons.push("VISUAL_KYC_UNDER_REVIEW");
      }
    }

    return {
      participationAllowed: blockedReasons.length === 0,
      blockedReasons,
      requiredChecks,
    };
  }
}
