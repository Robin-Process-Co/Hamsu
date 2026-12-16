import { Injectable } from "@nestjs/common";
import { query } from "./db";
import { EligibilityService } from "./kyc/eligibility.service";
import { FinnotechClient } from "./finnotech/finnotech.client";

export type MobileVerificationStatus = {
  recorded: boolean;
  e164Masked: string | null;
  ownershipMatchStatus: string;
  accessVerified: boolean;
  manuallyVerified: boolean;
  smsDeliverySupported: boolean | null;
  usableForRecovery: boolean;
};

export type GranularCheckStatus = {
  purpose: string;
  result: string;
  recordedAt: string | null;
};

export type AccountVerificationStatus = {
  userAccountId: string;
  email: string;
  accountCategory: string;
  registrationLifecycle: string;
  emailVerified: boolean;
  passwordSet: boolean;
  limitedDashboard: true;
  verificationRequired: boolean;
  participationBlocked: boolean;
  participationAllowed: boolean;
  blockedReasons: string[];
  mobile: MobileVerificationStatus;
  checks: GranularCheckStatus[];
  verificationCases: Array<{
    caseKind: string;
    status: string;
  }>;
  nextSteps: string[];
  providerNotes: {
    finnotechMode: string;
    finnotechOwnershipMatch: "mock" | "not_configured" | "awaiting_enablement" | "live_unavailable";
    outboundSms: "open_d121" | "mock_fixture";
    visualKyc: "mock_or_direct_api" | "d120_window" | "live_unavailable";
  };
};

/**
 * Read-model for limited-dashboard verification handoff (RA1–RA3 / RA9 / §11).
 * Granular checks remain distinguishable; eligibility is computed server-side.
 */
@Injectable()
export class VerificationStatusService {
  constructor(
    private readonly eligibility: EligibilityService,
    private readonly finnotech: FinnotechClient,
  ) {}

  async forUser(userAccountId: string): Promise<AccountVerificationStatus | null> {
    const { rows } = await query<{
      email: string;
      account_category: string;
      registration_lifecycle: string;
      email_verified_at: Date | null;
      password_set_at: Date | null;
    }>(
      `SELECT email, account_category, registration_lifecycle, email_verified_at, password_set_at
       FROM user_account WHERE user_account_id = $1`,
      [userAccountId],
    );
    const account = rows[0];
    if (!account) return null;

    const mobileRows = await query<{
      e164_number: string;
      ownership_match_status: string;
      access_verified_at: Date | null;
      manually_verified_at: Date | null;
      sms_delivery_supported: boolean | null;
      usable_for_recovery: boolean;
    }>(
      `SELECT e164_number, ownership_match_status, access_verified_at, manually_verified_at,
              sms_delivery_supported, usable_for_recovery
       FROM mobile_contact WHERE user_account_id = $1
       ORDER BY is_primary DESC, recorded_at ASC LIMIT 1`,
      [userAccountId],
    );
    const mobile = mobileRows.rows[0];

    const cases = await query<{ case_kind: string; status: string }>(
      `SELECT case_kind, status FROM verification_case
       WHERE user_account_id = $1 ORDER BY updated_at DESC LIMIT 20`,
      [userAccountId],
    );

    const checkRows = await query<{
      check_purpose: string;
      result: string;
      recorded_at: Date;
    }>(
      `SELECT vc.check_purpose, vc.result, vc.recorded_at
       FROM verification_check vc
       INNER JOIN verification_case c ON c.verification_case_id = vc.verification_case_id
       WHERE c.user_account_id = $1
       ORDER BY vc.recorded_at DESC`,
      [userAccountId],
    );
    const latest = new Map<string, GranularCheckStatus>();
    for (const c of checkRows.rows) {
      if (!latest.has(c.check_purpose)) {
        latest.set(c.check_purpose, {
          purpose: c.check_purpose,
          result: c.result,
          recordedAt: c.recorded_at?.toISOString?.() ?? String(c.recorded_at),
        });
      }
    }
    const checks = [...latest.values()];

    const gate = await this.eligibility.evaluate(userAccountId);
    const nextSteps = computeNextSteps(account.account_category, latest, mobile);

    const mode = this.finnotech.resolveMode();
    const visualUnavailable = this.finnotech.isVisualKycWindowUnavailable();

    return {
      userAccountId,
      email: account.email,
      accountCategory: account.account_category,
      registrationLifecycle: account.registration_lifecycle,
      emailVerified: Boolean(account.email_verified_at),
      passwordSet: Boolean(account.password_set_at),
      limitedDashboard: true,
      verificationRequired: !gate.participationAllowed,
      participationBlocked: !gate.participationAllowed,
      participationAllowed: gate.participationAllowed,
      blockedReasons: gate.blockedReasons,
      mobile: mobile
        ? {
            recorded: true,
            e164Masked: maskE164(mobile.e164_number),
            ownershipMatchStatus: mobile.ownership_match_status || "not_checked",
            accessVerified: Boolean(mobile.access_verified_at),
            manuallyVerified: Boolean(mobile.manually_verified_at),
            smsDeliverySupported: mobile.sms_delivery_supported,
            usableForRecovery: mobile.usable_for_recovery,
          }
        : {
            recorded: false,
            e164Masked: null,
            ownershipMatchStatus: "not_recorded",
            accessVerified: false,
            manuallyVerified: false,
            smsDeliverySupported: null,
            usableForRecovery: false,
          },
      checks,
      verificationCases: cases.rows.map((c) => ({
        caseKind: c.case_kind,
        status: c.status,
      })),
      nextSteps,
      providerNotes: {
        finnotechMode: mode,
        finnotechOwnershipMatch:
          mode === "mock"
            ? "mock"
            : mode === "live_unavailable"
              ? "live_unavailable"
              : process.env.FINNOTECH_CLIENT_ID
                ? "awaiting_enablement"
                : "not_configured",
        outboundSms:
          process.env.HAMSU_KYC_DEV_FIXTURES === "1" || process.env.KYC_SMS_MOCK === "1"
            ? "mock_fixture"
            : "open_d121",
        visualKyc: visualUnavailable
          ? "d120_window"
          : mode === "live_unavailable"
            ? "live_unavailable"
            : "mock_or_direct_api",
      },
    };
  }
}

function computeNextSteps(
  category: string,
  latest: Map<string, GranularCheckStatus>,
  mobile:
    | {
        ownership_match_status: string;
        access_verified_at: Date | null;
      }
    | undefined,
): string[] {
  const steps: string[] = [];
  const result = (p: string) => latest.get(p)?.result;

  if (category === "iranian_individual") {
    const ownership = mobile?.ownership_match_status || "not_checked";
    if (ownership !== "matched") steps.push("national_id_mobile_ownership_match");
    else if (!mobile?.access_verified_at && result("sms_access") !== "passed") {
      steps.push("sms_access_verification");
    } else if (result("visual_kyc") === "under_review") {
      steps.push("visual_kyc_human_review");
    } else if (result("visual_kyc") !== "approved") {
      steps.push("visual_kyc_direct_api");
    }
  } else if (category === "non_iranian_individual") {
    if (result("support_identity_review") !== "approved") steps.push("support_identity_review");
    if (result("support_mobile_review") !== "approved") steps.push("support_mobile_review");
  } else if (category === "legal_entity_operator") {
    if (result("ceo_kyc") !== "approved" && result("ceo_kyc") !== "passed") {
      steps.push("ceo_kyc");
    }
    if (result("company_info") !== "passed" && result("company_info") !== "approved") {
      steps.push("company_kyb");
    }
    if (result("ceo_relationship") !== "approved" && result("ceo_relationship") !== "passed") {
      steps.push("ceo_relationship");
    }
    if (result("signing_authority") !== "approved" && result("signing_authority") !== "established") {
      steps.push("authority_verification");
    }
  }
  return steps;
}

function maskE164(e164: string): string {
  if (e164.length < 6) return "***";
  return `${e164.slice(0, 4)}***${e164.slice(-2)}`;
}
