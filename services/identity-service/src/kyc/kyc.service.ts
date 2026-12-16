import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { randomUUID } from "crypto";
import { query } from "../db";
import { generateOtpCode, hashOtp } from "../crypto";
import { FinnotechClient, VIDEO_MAX_BYTES } from "../finnotech/finnotech.client";
import { EligibilityService } from "./eligibility.service";
import { SessionService } from "../session.service";

type CaseKind =
  | "iranian_individual_kyc"
  | "non_iranian_identity"
  | "non_iranian_mobile"
  | "ceo_kyc"
  | "company_kyb"
  | "authority"
  | "representative_change";

/**
 * Product KYC/KYB orchestration for the main plane.
 * Keeps ownership, SMS access, visual KYC, company evidence, and authority as separate checks.
 */
@Injectable()
export class KycService {
  constructor(
    private readonly finnotech: FinnotechClient,
    private readonly eligibilityService: EligibilityService,
    private readonly sessions: SessionService,
  ) {}

  async requireSessionUser(sessionId?: string): Promise<string> {
    if (!sessionId) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Session required" });
    }
    const session = await this.sessions.loadActiveSession(sessionId);
    if (!session) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Session invalid" });
    }
    return session.userAccountId;
  }

  private async ensureCase(
    userAccountId: string,
    caseKind: CaseKind,
    partyType: "natural_person" | "legal_entity" | "representative_authority",
    partyId: string,
  ): Promise<string> {
    const existing = await query<{ verification_case_id: string }>(
      `SELECT verification_case_id FROM verification_case
       WHERE user_account_id = $1 AND case_kind = $2
         AND status NOT IN ('rejected')
       ORDER BY updated_at DESC LIMIT 1`,
      [userAccountId, caseKind],
    );
    if (existing.rows[0]) return existing.rows[0].verification_case_id;

    const id = randomUUID();
    const now = new Date().toISOString();
    await query(
      `INSERT INTO verification_case (
         verification_case_id, party_type, party_id, user_account_id, case_kind,
         provider, status, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,'finnotech','in_progress',$6,$6)`,
      [id, partyType, partyId, userAccountId, caseKind, now],
    );
    return id;
  }

  private async recordCheck(input: {
    caseId: string;
    purpose: string;
    providerOperation: string | null;
    result: string;
    payloadRef: string | null;
  }): Promise<void> {
    await query(
      `INSERT INTO verification_check (
         verification_check_id, verification_case_id, check_purpose, provider_operation,
         result, provider_payload_ref, recorded_at
       ) VALUES ($1,$2,$3,$4,$5,$6,NOW())`,
      [
        randomUUID(),
        input.caseId,
        input.purpose,
        input.providerOperation,
        input.result,
        input.payloadRef,
      ],
    );
  }

  private async setCaseStatus(caseId: string, status: string): Promise<void> {
    await query(
      `UPDATE verification_case SET status = $2, updated_at = NOW() WHERE verification_case_id = $1`,
      [caseId, status],
    );
  }

  async startOwnershipMatch(userAccountId: string) {
    const account = await query<{ account_category: string }>(
      `SELECT account_category FROM user_account WHERE user_account_id = $1`,
      [userAccountId],
    );
    if (account.rows[0]?.account_category !== "iranian_individual") {
      throw new ServiceUnavailableException({
        code: "OWNERSHIP_MATCH_UNAVAILABLE",
        message: "National-ID/mobile ownership match applies to Iranian individual accounts only",
      });
    }

    const identity = await query<{ national_id_number: string }>(
      `SELECT national_id_number FROM iranian_national_identity WHERE user_account_id = $1`,
      [userAccountId],
    );
    const mobile = await query<{ mobile_contact_id: string; e164_number: string }>(
      `SELECT mobile_contact_id, e164_number FROM mobile_contact
       WHERE user_account_id = $1 ORDER BY is_primary DESC, recorded_at ASC LIMIT 1`,
      [userAccountId],
    );
    if (!identity.rows[0] || !mobile.rows[0]) {
      throw new ServiceUnavailableException({
        code: "MOBILE_NOT_RECORDED",
        message: "National ID and recorded mobile are required before ownership match",
      });
    }

    const caseId = await this.ensureCase(
      userAccountId,
      "iranian_individual_kyc",
      "natural_person",
      userAccountId,
    );

    const result = await this.finnotech.ownershipMatch({
      nationalId: identity.rows[0].national_id_number,
      mobileE164: mobile.rows[0].e164_number,
    });

    const ownershipStatus =
      result.outcome === "matched"
        ? "matched"
        : result.outcome === "mismatched"
          ? "mismatched"
          : result.outcome === "indeterminate"
            ? "indeterminate"
            : "technical_failure";

    await query(
      `UPDATE mobile_contact SET ownership_match_status = $2 WHERE mobile_contact_id = $1`,
      [mobile.rows[0].mobile_contact_id, ownershipStatus],
    );

    await this.recordCheck({
      caseId,
      purpose: "national_id_mobile_ownership",
      providerOperation: "ownership_match",
      result: ownershipStatus === "matched" ? "matched" : ownershipStatus,
      payloadRef: result.trackingId,
    });

    if (result.outcome === "technical_failure") {
      await this.setCaseStatus(caseId, "technical_failure");
      throw new ServiceUnavailableException({
        code:
          result.mode === "live_unavailable"
            ? "PROVIDER_ENABLEMENT_PENDING"
            : "PROVIDER_NOT_CONFIGURED",
        message:
          "Ownership-match provider step is unavailable; status was not set to matched",
        trackingId: result.trackingId,
        verificationMode: result.mode,
      });
    }

    await this.setCaseStatus(caseId, "in_progress");
    return {
      accepted: true as const,
      outcome: result.outcome,
      trackingId: result.trackingId,
      verificationMode: result.mode,
      ownershipMatchStatus: ownershipStatus,
    };
  }

  async startSmsAccess(userAccountId: string) {
    const mobile = await query<{
      mobile_contact_id: string;
      e164_number: string;
      ownership_match_status: string;
    }>(
      `SELECT mobile_contact_id, e164_number, ownership_match_status FROM mobile_contact
       WHERE user_account_id = $1 ORDER BY is_primary DESC, recorded_at ASC LIMIT 1`,
      [userAccountId],
    );
    const row = mobile.rows[0];
    if (!row || row.ownership_match_status !== "matched") {
      throw new BadRequestException({
        code: "OWNERSHIP_REQUIRED",
        message: "SMS access verification requires a matched ownership check first",
      });
    }

    const caseId = await this.ensureCase(
      userAccountId,
      "iranian_individual_kyc",
      "natural_person",
      userAccountId,
    );

    // D-121 outbound SMS mapping remains OPEN — mock/synthetic delivery only.
    const smsMock =
      process.env.HAMSU_KYC_DEV_FIXTURES === "1" ||
      process.env.KYC_SMS_MOCK === "1" ||
      this.finnotech.resolveMode() === "mock";

    if (!smsMock) {
      throw new ServiceUnavailableException({
        code: "SMS_PROVIDER_OPEN",
        message:
          "Outbound SMS provider mapping remains OPEN (D-121); SMS access cannot be completed without a selected provider or mock fixtures",
      });
    }

    const code = generateOtpCode();
    const challengeId = randomUUID();
    const now = new Date();
    const expires = new Date(now.getTime() + 10 * 60_000);
    await query(
      `INSERT INTO auth_challenge (
         challenge_id, purpose, user_account_id, registration_request_id, destination_hint,
         code_hash, expires_at, created_at, status, attempt_count, send_count, restricted_until
       ) VALUES ($1,'sms_access',$2,NULL,NULL,$3,$4,$5,'open',0,1,NULL)`,
      [challengeId, userAccountId, hashOtp(code), expires.toISOString(), now.toISOString()],
    );

    await this.recordCheck({
      caseId,
      purpose: "sms_access",
      providerOperation: "sms_access_mock",
      result: "pending",
      payloadRef: challengeId,
    });

    return {
      accepted: true as const,
      challengeId,
      verificationMode: "mock" as const,
      /** Present only under explicit fixture flag — never log the code. */
      ...(process.env.HAMSU_KYC_DEV_FIXTURES === "1" ? { devMockCode: code } : {}),
    };
  }

  async completeSmsAccess(userAccountId: string, challengeId: string, code: string) {
    const challenge = await query<{
      challenge_id: string;
      user_account_id: string;
      purpose: string;
      status: string;
      code_hash: string;
      expires_at: Date;
      attempt_count: number;
    }>(`SELECT * FROM auth_challenge WHERE challenge_id = $1`, [challengeId]);
    const row = challenge.rows[0];
    if (
      !row ||
      row.user_account_id !== userAccountId ||
      row.purpose !== "sms_access" ||
      row.status !== "open"
    ) {
      throw new BadRequestException({
        code: "CHALLENGE_INVALID",
        message: "SMS access challenge is invalid",
      });
    }
    if (new Date(row.expires_at).getTime() < Date.now()) {
      throw new BadRequestException({
        code: "CHALLENGE_EXPIRED",
        message: "SMS access challenge expired",
      });
    }
    if (row.code_hash !== hashOtp(code.trim())) {
      await query(
        `UPDATE auth_challenge SET attempt_count = attempt_count + 1 WHERE challenge_id = $1`,
        [challengeId],
      );
      throw new BadRequestException({
        code: "OTP_INVALID",
        message: "Invalid verification code",
      });
    }

    await query(
      `UPDATE auth_challenge SET status = 'consumed', consumed_at = NOW() WHERE challenge_id = $1`,
      [challengeId],
    );
    await query(
      `UPDATE mobile_contact
       SET access_verified_at = NOW(),
           sms_delivery_supported = TRUE,
           usable_for_recovery = TRUE
       WHERE user_account_id = $1`,
      [userAccountId],
    );

    const caseId = await this.ensureCase(
      userAccountId,
      "iranian_individual_kyc",
      "natural_person",
      userAccountId,
    );
    await this.recordCheck({
      caseId,
      purpose: "sms_access",
      providerOperation: "sms_access_mock",
      result: "passed",
      payloadRef: challengeId,
    });

    return { accepted: true as const, accessVerified: true as const, verificationMode: "mock" as const };
  }

  async submitVisualKyc(
    userAccountId: string,
    input: {
      birthDate: string;
      nationalCardSerial: string;
      videoBase64: string;
      contentType?: string;
    },
  ) {
    const ownership = await query<{ ownership_match_status: string; access_verified_at: Date | null }>(
      `SELECT ownership_match_status, access_verified_at FROM mobile_contact
       WHERE user_account_id = $1 ORDER BY is_primary DESC LIMIT 1`,
      [userAccountId],
    );
    const m = ownership.rows[0];
    if (!m || m.ownership_match_status !== "matched" || !m.access_verified_at) {
      throw new BadRequestException({
        code: "PREREQUISITES_INCOMPLETE",
        message: "Visual KYC requires matched ownership and verified SMS access first",
      });
    }

    const identity = await query<{ national_id_number: string }>(
      `SELECT national_id_number FROM iranian_national_identity WHERE user_account_id = $1`,
      [userAccountId],
    );
    if (!identity.rows[0]) {
      throw new BadRequestException({
        code: "NATIONAL_ID_REQUIRED",
        message: "National ID is required for Visual KYC",
      });
    }

    let videoBytes: Buffer;
    try {
      videoBytes = Buffer.from(input.videoBase64, "base64");
    } catch {
      throw new BadRequestException({
        code: "VIDEO_INVALID",
        message: "Video payload is invalid",
      });
    }
    if (videoBytes.length > VIDEO_MAX_BYTES) {
      throw new BadRequestException({
        code: "VIDEO_TOO_LARGE",
        message: "Visual KYC video must be at most 5 MB",
      });
    }

    const caseId = await this.ensureCase(
      userAccountId,
      "iranian_individual_kyc",
      "natural_person",
      userAccountId,
    );

    const result = await this.finnotech.submitVisualKyc({
      nationalId: identity.rows[0].national_id_number,
      birthDate: input.birthDate,
      nationalCardSerial: input.nationalCardSerial,
      videoBytes,
      contentType: input.contentType || "video/webm",
    });

    if (result.outcome === "temporarily_unavailable") {
      // D-120: do not reject identity; do not auto-queue.
      await this.recordCheck({
        caseId,
        purpose: "visual_kyc",
        providerOperation: "compareLiveVideoWithNationalCard",
        result: "indeterminate",
        payloadRef: result.trackingId,
      });
      throw new ServiceUnavailableException({
        code: "VISUAL_KYC_TEMPORARILY_UNAVAILABLE",
        message:
          "Visual KYC is temporarily unavailable. Try again later. This is not an identity rejection.",
        trackingId: result.trackingId,
        verificationMode: result.mode,
      });
    }

    if (result.outcome === "technical_failure") {
      await this.recordCheck({
        caseId,
        purpose: "visual_kyc",
        providerOperation: "compareLiveVideoWithNationalCard",
        result: "technical_failure",
        payloadRef: result.trackingId,
      });
      throw new ServiceUnavailableException({
        code: "VISUAL_KYC_PROVIDER_FAILURE",
        message: "Visual KYC provider step failed; identity was not rejected",
        trackingId: result.trackingId,
        verificationMode: result.mode,
      });
    }

    // D-119: scores → human review only; never auto-approve/reject.
    await this.recordCheck({
      caseId,
      purpose: "visual_kyc",
      providerOperation: "compareLiveVideoWithNationalCard",
      result: "under_review",
      payloadRef: result.trackingId,
    });
    await this.setCaseStatus(caseId, "under_review");

    // Store opaque object key only (no biometric bytes in DB).
    await query(
      `INSERT INTO verification_document (
         verification_document_id, verification_case_id, document_code, object_key, content_type, uploaded_at
       ) VALUES ($1,$2,'visual_kyc_video',$3,$4,NOW())`,
      [
        randomUUID(),
        caseId,
        `kyc-video/${userAccountId}/${result.trackingId}`,
        input.contentType || "video/webm",
      ],
    );

    return {
      accepted: true as const,
      routedToHumanReview: true as const,
      trackingId: result.trackingId,
      verificationMode: result.mode,
      // Scores returned for operator tooling later — not for client auto-decide.
      scoresForReviewOnly: {
        faceMatchPercent: result.faceMatchPercent,
        livenessIndicated: result.livenessIndicated,
      },
    };
  }

  async submitNonIranianPassport(
    userAccountId: string,
    input: {
      countryOfIssuance: string;
      passportNumber: string;
      objectKey?: string;
    },
  ) {
    const account = await query<{ account_category: string }>(
      `SELECT account_category FROM user_account WHERE user_account_id = $1`,
      [userAccountId],
    );
    if (account.rows[0]?.account_category !== "non_iranian_individual") {
      throw new BadRequestException({
        code: "CATEGORY_MISMATCH",
        message: "Passport submission applies to non-Iranian individual accounts",
      });
    }

    const country = input.countryOfIssuance.trim();
    const number = input.passportNumber.trim();
    if (!country || !number) {
      throw new BadRequestException({
        code: "VALIDATION",
        message: "countryOfIssuance and passportNumber are required",
      });
    }

    const dup = await query<{ user_account_id: string }>(
      `SELECT user_account_id FROM passport_document
       WHERE country_of_issuance = $1 AND passport_number = $2
         AND is_current = TRUE AND superseded_at IS NULL
         AND user_account_id <> $3
       LIMIT 1`,
      [country, number, userAccountId],
    );
    if (dup.rows[0]) {
      throw new BadRequestException({
        code: "DUPLICATE_PASSPORT",
        message: "This passport is already associated with another account",
      });
    }

    await query(
      `UPDATE passport_document SET is_current = FALSE, superseded_at = NOW()
       WHERE user_account_id = $1 AND is_current = TRUE`,
      [userAccountId],
    );
    await query(
      `INSERT INTO passport_document (
         passport_document_id, user_account_id, country_of_issuance, passport_number,
         is_current, object_key, created_at
       ) VALUES ($1,$2,$3,$4,TRUE,$5,NOW())`,
      [randomUUID(), userAccountId, country, number, input.objectKey || null],
    );

    const caseId = await this.ensureCase(
      userAccountId,
      "non_iranian_identity",
      "natural_person",
      userAccountId,
    );
    await this.recordCheck({
      caseId,
      purpose: "support_identity_review",
      providerOperation: null,
      result: "pending",
      payloadRef: null,
    });
    await this.setCaseStatus(caseId, "under_review");

    const mobileCaseId = await this.ensureCase(
      userAccountId,
      "non_iranian_mobile",
      "natural_person",
      userAccountId,
    );
    await this.recordCheck({
      caseId: mobileCaseId,
      purpose: "support_mobile_review",
      providerOperation: null,
      result: "pending",
      payloadRef: null,
    });
    await this.setCaseStatus(mobileCaseId, "under_review");

    return {
      accepted: true as const,
      identityCaseStatus: "under_review" as const,
      mobileCaseStatus: "under_review" as const,
      note: "No video or Iranian-mobile requirement is imposed for non-Iranian applicants",
    };
  }

  async startCompanyKyb(userAccountId: string) {
    const op = await query<{
      organization_id: string;
      company_registration_info: string;
      legal_name: string;
    }>(
      `SELECT o.organization_id, o.company_registration_info, o.legal_name
       FROM organization_operator oo
       INNER JOIN organization o ON o.organization_id = oo.organization_id
       WHERE oo.user_account_id = $1`,
      [userAccountId],
    );
    const org = op.rows[0];
    if (!org) {
      throw new BadRequestException({
        code: "ORGANIZATION_REQUIRED",
        message: "Legal-entity operator organization is required",
      });
    }

    const caseId = await this.ensureCase(
      userAccountId,
      "company_kyb",
      "legal_entity",
      org.organization_id,
    );

    const result = await this.finnotech.companyInfo({
      companyRegistrationInfo: org.company_registration_info,
    });

    if (result.outcome === "technical_failure") {
      await this.recordCheck({
        caseId,
        purpose: "company_info",
        providerOperation: "companyInfo",
        result: "technical_failure",
        payloadRef: result.trackingId,
      });
      throw new ServiceUnavailableException({
        code: "KYB_PROVIDER_UNAVAILABLE",
        message: "Company information lookup is unavailable",
        trackingId: result.trackingId,
        verificationMode: result.mode,
      });
    }

    await this.recordCheck({
      caseId,
      purpose: "company_info",
      providerOperation: "companyInfo",
      result: "passed",
      payloadRef: result.trackingId,
    });
    await query(
      `UPDATE organization SET kyb_status = 'company_info_evidence', updated_at = NOW()
       WHERE organization_id = $1`,
      [org.organization_id],
    );
    await this.setCaseStatus(caseId, "in_progress");

    // CEO relationship + authority remain separate — evidence does not establish them.
    const authCaseId = await this.ensureCase(
      userAccountId,
      "authority",
      "representative_authority",
      org.organization_id,
    );
    await this.recordCheck({
      caseId: authCaseId,
      purpose: "ceo_relationship",
      providerOperation: null,
      result: "pending",
      payloadRef: null,
    });
    await this.recordCheck({
      caseId: authCaseId,
      purpose: "signing_authority",
      providerOperation: null,
      result: "pending",
      payloadRef: null,
    });

    const ceoCaseId = await this.ensureCase(
      userAccountId,
      "ceo_kyc",
      "natural_person",
      userAccountId,
    );
    await this.recordCheck({
      caseId: ceoCaseId,
      purpose: "ceo_kyc",
      providerOperation: null,
      result: "pending",
      payloadRef: null,
    });

    return {
      accepted: true as const,
      companyInfoEvidenceOnly: true as const,
      trackingId: result.trackingId,
      verificationMode: result.mode,
      evidenceSummary: result.evidenceSummary,
      note: "Company lookup is evidence only; CEO identity and signing authority remain separate",
    };
  }

  async evaluateEligibility(userAccountId: string) {
    return this.eligibilityService.evaluate(userAccountId);
  }

  /**
   * Representative-change request (kyc-eligibility.md §6).
   * Distinct from initial `authority` verification. The active representative stays
   * active until a later `kyc:decide` approval. Document codes are opaque refs;
   * jurisdiction checklists stay unpublished and are not invented here.
   */
  async submitRepresentativeChange(
    actorUserId: string,
    input: {
      organizationId: string;
      proposedUserAccountId: string;
      documents: Array<{ documentCode: string; objectKey: string }>;
    },
  ) {
    const documents = (input.documents || []).filter(
      (d) => d.documentCode?.trim() && d.objectKey?.trim(),
    );
    if (!input.organizationId || !input.proposedUserAccountId || documents.length === 0) {
      throw new BadRequestException({
        code: "VALIDATION",
        message: "Organization, proposed representative, and at least one document reference are required",
      });
    }
    if (input.proposedUserAccountId === actorUserId) {
      throw new BadRequestException({
        code: "VALIDATION",
        message: "Proposed representative must be a different account",
      });
    }

    const active = await query<{ representative_authority_id: string }>(
      `SELECT representative_authority_id FROM representative_authority
       WHERE organization_id = $1 AND user_account_id = $2
         AND status = 'active' AND is_active_v1 = TRUE
       LIMIT 1`,
      [input.organizationId, actorUserId],
    );
    if (!active.rows[0]) {
      throw new ForbiddenException({
        code: "NOT_ACTIVE_REPRESENTATIVE",
        message: "Only the active representative can submit a representative change",
      });
    }

    const proposed = await query<{ user_account_id: string }>(
      `SELECT user_account_id FROM user_account WHERE user_account_id = $1`,
      [input.proposedUserAccountId],
    );
    if (!proposed.rows[0]) {
      throw new NotFoundException({ code: "NOT_FOUND", message: "Proposed representative not found" });
    }

    const open = await query<{ verification_case_id: string }>(
      `SELECT c.verification_case_id
       FROM verification_case c
       INNER JOIN representative_authority r
         ON r.representative_authority_id = c.party_id
       WHERE c.case_kind = 'representative_change'
         AND r.organization_id = $1
         AND c.status NOT IN ('approved', 'rejected')
       LIMIT 1`,
      [input.organizationId],
    );
    if (open.rows[0]) {
      throw new ConflictException({
        code: "OPEN_REPRESENTATIVE_CHANGE",
        message: "A representative change is already under review",
      });
    }

    const authorityId = randomUUID();
    const caseId = randomUUID();
    const now = new Date().toISOString();
    await query(
      `INSERT INTO representative_authority (
         representative_authority_id, organization_id, user_account_id, status,
         is_active_v1, signing_authority_status, created_at, updated_at
       ) VALUES ($1,$2,$3,'pending',FALSE,'pending',$4,$4)`,
      [authorityId, input.organizationId, input.proposedUserAccountId, now],
    );
    await query(
      `INSERT INTO verification_case (
         verification_case_id, party_type, party_id, user_account_id, case_kind,
         status, created_at, updated_at
       ) VALUES ($1,'representative_authority',$2,$3,'representative_change','under_review',$4,$4)`,
      [caseId, authorityId, actorUserId, now],
    );
    for (const doc of documents) {
      await query(
        `INSERT INTO verification_document (
           verification_document_id, verification_case_id, document_code, object_key, content_type, uploaded_at
         ) VALUES ($1,$2,$3,$4,NULL,$5)`,
        [randomUUID(), caseId, doc.documentCode.trim(), doc.objectKey.trim(), now],
      );
    }
    return {
      verificationCaseId: caseId,
      representativeAuthorityId: authorityId,
      status: "under_review" as const,
      documentCount: documents.length,
    };
  }

  /**
   * Synthetic fixture helper for isolated tests. Disabled unless HAMSU_KYC_DEV_FIXTURES=1.
   */
  async fixtureMarkCheck(userAccountId: string, purpose: string, result: string) {
    if (process.env.HAMSU_KYC_DEV_FIXTURES !== "1") {
      throw new ServiceUnavailableException({
        code: "FIXTURES_DISABLED",
        message: "KYC fixtures are disabled",
      });
    }
    const allowed = new Set([
      "national_id_mobile_ownership",
      "sms_access",
      "visual_kyc",
      "support_identity_review",
      "support_mobile_review",
      "ceo_kyc",
      "company_info",
      "ceo_relationship",
      "signing_authority",
    ]);
    if (!allowed.has(purpose)) {
      throw new BadRequestException({ code: "VALIDATION", message: "Unknown check purpose" });
    }
    const caseKind: CaseKind =
      purpose.startsWith("support_identity")
        ? "non_iranian_identity"
        : purpose.startsWith("support_mobile")
          ? "non_iranian_mobile"
          : purpose === "company_info"
            ? "company_kyb"
            : purpose === "ceo_kyc"
              ? "ceo_kyc"
              : purpose === "ceo_relationship" || purpose === "signing_authority"
                ? "authority"
                : "iranian_individual_kyc";
    const caseId = await this.ensureCase(
      userAccountId,
      caseKind,
      caseKind === "company_kyb" || caseKind === "authority" ? "legal_entity" : "natural_person",
      userAccountId,
    );
    await this.recordCheck({
      caseId,
      purpose,
      providerOperation: "fixture",
      result,
      payloadRef: `fixture-${purpose}`,
    });
    if (result === "approved" || result === "matched" || result === "passed") {
      await this.setCaseStatus(
        caseId,
        purpose === "visual_kyc" || purpose.startsWith("support_") ? "approved" : "in_progress",
      );
    }
    if (purpose === "visual_kyc" && result === "under_review") {
      await this.setCaseStatus(caseId, "under_review");
    }
    return { accepted: true as const, purpose, result, fixture: true as const };
  }
}
