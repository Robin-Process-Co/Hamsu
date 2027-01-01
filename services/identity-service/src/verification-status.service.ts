import { Injectable } from "@nestjs/common";
import { query } from "./db";
import { identityFinnotechServiceReady } from "./finnotech-runtime";
import { identityDocumentPipeline, passportImageState, type FileState } from "./kyc/identity-documents";
import { foreignCompanyStatus, type ForeignCompanyStatus } from "./kyc/foreign-company.status";
import { boardListingFinished } from "./kyc/kyc.service";
import { testMark, type TestMark } from "./participation/synthetic-account";
import { accessCodeSmsReady } from "./sms/access-code-sms";
import { NEW_VIDEO_REQUESTED } from "./support.service";
import { maskE164 } from "./validation/iran";

export type MobileVerificationStatus = {
  recorded: boolean;
  e164Masked: string | null;
  ownershipMatchStatus: string;
  accessVerified: boolean;
  manuallyVerified: boolean;
  smsDeliverySupported: boolean | null;
  usableForRecovery: boolean;
};

export type AccountVerificationStatus = {
  userAccountId: string;
  email: string;
  accountCategory: string;
  registrationLifecycle: string;
  emailVerified: boolean;
  passwordSet: boolean;
  limitedDashboard: true;
  verificationRequired: true;
  participationBlocked: true;
  /** A test account (D-362). Shown beside the real status, which it does not change. Null for every other account. */
  syntheticTest: TestMark | null;
  mobile: MobileVerificationStatus;
  verificationCases: Array<{
    caseKind: string;
    status: string;
    /** Reviewer's request, shown while correction is required or, on an approved CEO case, a new video. */
    correctionReason: string | null;
    updatedAt: string;
  }>;
  /** Latest Visual KYC attempt: none, awaiting human review, or provider unavailable (D-120). */
  visualKyc: "not_submitted" | "submitted" | "temporarily_unavailable";
  passportRecorded: boolean;
  /** The image of the current passport. Null for every account that has no passport step of its own. */
  passportImage: FileState | null;
  /** Company national ID and CEO national code were entered; the values are never returned. */
  companyIdentifiersRecorded: boolean;
  /** Company accounts: the two halves of the CEO case. Null for a person. */
  representative: { boardListingFinished: boolean; identityEvidenceRecorded: boolean } | null;
  /** Only for a company registered outside Iran, which has its own path (D-209). */
  foreignCompany: ForeignCompanyStatus | null;
  /** Whether identity files are taken at all now: the private store and the virus scanner are configured. */
  uploadsOpen: boolean;
  nextSteps: string[];
  /** Admin-managed Finnotech service readiness (D-139). Not an approval or eligibility signal. */
  providers: {
    shahkar: boolean;
    smsOtp: boolean;
    visualKyc: boolean;
    /** Company info, board members and signatories ready (D-140 amendment). */
    corporateKyb: boolean;
  };
};

/**
 * Read-model for limited-dashboard verification handoff (RA1–RA3 / RA9).
 * Does not invent Finnotech success or SMS delivery.
 */
@Injectable()
export class VerificationStatusService {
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

    // Latest case per kind: earlier decided cases do not mask the current one.
    const cases = await query<{
      case_kind: string;
      status: string;
      decision_reason: string | null;
      video_reason: string | null;
      updated_at: Date;
    }>(
      `SELECT DISTINCT ON (case_kind) case_kind, status, decision_reason, updated_at,
              (SELECT a.reason FROM verification_decision_audit a
               WHERE a.verification_case_id = c.verification_case_id AND a.outcome = '${NEW_VIDEO_REQUESTED}'
               ORDER BY a.decided_at DESC LIMIT 1) AS video_reason
       FROM verification_case c
       WHERE user_account_id = $1 AND status <> 'closed'
       ORDER BY case_kind, created_at DESC`,
      [userAccountId],
    );
    const visual = await query<{ result: string }>(
      `SELECT k.result FROM verification_check k
       JOIN verification_case c ON c.verification_case_id = k.verification_case_id
       WHERE c.user_account_id = $1 AND c.status <> 'closed' AND k.check_purpose = 'visual_kyc'
       ORDER BY k.recorded_at DESC LIMIT 1`,
      [userAccountId],
    );
    const passport = await query(
      `SELECT 1 FROM passport_document WHERE user_account_id = $1 AND is_current = TRUE LIMIT 1`,
      [userAccountId],
    );

    const nextSteps: string[] = [];
    if (account.account_category === "iranian_individual") {
      nextSteps.push("national_id_mobile_ownership_match");
      nextSteps.push("sms_access_verification");
      nextSteps.push("visual_kyc_direct_api");
    } else if (account.account_category === "non_iranian_individual") {
      nextSteps.push("support_identity_review");
      nextSteps.push("support_mobile_review");
    } else if (account.account_category === "legal_entity_operator") {
      nextSteps.push("ceo_kyc");
      nextSteps.push("company_kyb");
      nextSteps.push("authority_verification");
    }

    const [shahkar, visualKyc, kybCompany, kybBoard, kybSignatories] = await Promise.all([
      identityFinnotechServiceReady("shahkar"),
      identityFinnotechServiceReady("visualKyc"),
      identityFinnotechServiceReady("companyInfo"),
      identityFinnotechServiceReady("boardMembers"),
      identityFinnotechServiceReady("authorizedSignatories"),
    ]);
    // Membership matching is optional evidence while its contract is pending (D-140 amendment).
    // Each company case needs only its own service, so the form is open when one of them can run.
    const corporateKyb = kybCompany || kybBoard || kybSignatories;
    let companyIdentifiersRecorded = false;
    let representative: AccountVerificationStatus["representative"] = null;
    if (account.account_category === "legal_entity_operator") {
      const ids = await query<{ recorded: boolean; evidence: boolean; listing: string | null }>(
        `SELECT (o.company_national_id IS NOT NULL AND op.ceo_national_code IS NOT NULL) AS recorded,
                op.ceo_identity_evidence_at IS NOT NULL AS evidence,
                (SELECT k.result FROM verification_check k JOIN verification_case c USING (verification_case_id)
                 WHERE c.user_account_id = op.user_account_id AND c.case_kind = 'ceo_kyc' AND k.check_purpose = 'ceo_board_listing'
                 ORDER BY k.recorded_at DESC LIMIT 1) AS listing
         FROM organization_operator op JOIN organization o USING (organization_id)
         WHERE op.user_account_id = $1`,
        [userAccountId],
      );
      companyIdentifiersRecorded = Boolean(ids.rows[0]?.recorded);
      const listing = ids.rows[0]?.listing ?? null;
      representative = {
        boardListingFinished: boardListingFinished(listing),
        identityEvidenceRecorded: Boolean(ids.rows[0]?.evidence),
      };
    }
    const lastVisual = visual.rows[0]?.result;
    // No video is asked for while a case of the company is rejected.
    const companyRejected = cases.rows.some((c) => c.status === "rejected");

    return {
      userAccountId,
      email: account.email,
      accountCategory: account.account_category,
      registrationLifecycle: account.registration_lifecycle,
      emailVerified: Boolean(account.email_verified_at),
      passwordSet: Boolean(account.password_set_at),
      limitedDashboard: true,
      verificationRequired: true,
      participationBlocked: true,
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
      verificationCases: cases.rows.map((c) => ({
        caseKind: c.case_kind,
        status: c.status,
        correctionReason: c.status === "correction_required" ? c.decision_reason
          : c.case_kind === "ceo_kyc" && c.status === "approved" && representative?.identityEvidenceRecorded === false && !companyRejected ? c.video_reason
          : null,
        updatedAt: new Date(c.updated_at).toISOString(),
      })),
      // `indeterminate`: the provider compared nothing, so no video counts as submitted.
      visualKyc: !lastVisual || lastVisual === "indeterminate"
        ? "not_submitted"
        : lastVisual === "technical_failure"
          ? "temporarily_unavailable"
          : "submitted",
      passportRecorded: Boolean(passport.rows[0]),
      passportImage: account.account_category === "non_iranian_individual" ? await passportImageState(userAccountId) : null,
      uploadsOpen: identityDocumentPipeline() !== null,
      syntheticTest: await testMark(userAccountId),
      nextSteps,
      companyIdentifiersRecorded,
      representative,
      foreignCompany: account.account_category === "legal_entity_operator" ? await foreignCompanyStatus(userAccountId) : null,
      providers: { shahkar, smsOtp: accessCodeSmsReady(), visualKyc, corporateKyb },
    };
  }
}
