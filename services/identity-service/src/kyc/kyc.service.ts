import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { PoolClient } from "pg";
import { randomUUID } from "crypto";
import { query, withTransaction } from "../db";
import { OtpChallengeService } from "../otp/otp-challenge.service";
import {
  FinnotechServiceUnavailable,
  VISUAL_KYC_VIDEO_MAX_BYTES,
  compareLiveVideoWithNationalCard,
  sendFinnotextOtp,
  shahkarVerify,
} from "./finnotech-kyc.client";

/** Case kinds the Main journeys create (data-models.md §2.5). */
export type ApplicantCaseKind =
  | "iranian_individual_kyc"
  | "company_kyb"
  | "ceo_kyc"
  | "authority"
  | "non_iranian_identity"
  | "non_iranian_mobile";

/** OTP purpose for mobile possession (SMS access, data-models.md §2.5A). */
export const SMS_ACCESS_PURPOSE = "sms_access";

/** Statuses in which the applicant may still act on a case. */
const APPLICANT_ACTIONABLE = new Set(["not_started", "in_progress", "correction_required"]);

type CaseRow = {
  verification_case_id: string;
  status: string;
  case_kind: string;
};

function providerUnavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: "PROVIDER_NOT_ENABLED",
    message: "This verification service is not available yet. Nothing was changed.",
  });
}

function caseClosedError(status: string): HttpException {
  if (status === "approved") {
    return new ConflictException({ code: "CASE_APPROVED", message: "This verification is already approved" });
  }
  if (status === "rejected") {
    return new ConflictException({ code: "CASE_REJECTED", message: "This verification was rejected" });
  }
  return new ConflictException({ code: "CASE_UNDER_REVIEW", message: "This verification is under review" });
}

/**
 * Main-plane KYC/KYB applicant journeys.
 * Ownership, possession, Visual KYC, company evidence, and signing authority stay
 * separate checks. No step approves a case, and nothing here computes eligibility.
 */
@Injectable()
export class KycService {
  private readonly visualInFlight = new Set<string>();

  constructor(private readonly otp: OtpChallengeService) {}

  private async category(userAccountId: string): Promise<string | null> {
    const { rows } = await query<{ account_category: string }>(
      `SELECT account_category FROM user_account WHERE user_account_id = $1`,
      [userAccountId],
    );
    return rows[0]?.account_category ?? null;
  }

  private async requireCategory(userAccountId: string, expected: string): Promise<void> {
    if ((await this.category(userAccountId)) !== expected) {
      throw new BadRequestException({
        code: "CATEGORY_MISMATCH",
        message: "This verification step does not apply to this account",
      });
    }
  }

  /** Serializes case creation and transitions for one applicant and case kind. */
  private async lockApplicantCase(
    client: PoolClient,
    userAccountId: string,
    kind: ApplicantCaseKind,
  ): Promise<void> {
    await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
      `kyc:${userAccountId}:${kind}`,
    ]);
  }

  private async latestCase(
    client: PoolClient | null,
    userAccountId: string,
    kind: ApplicantCaseKind,
  ): Promise<CaseRow | null> {
    const sql = `SELECT verification_case_id, status, case_kind FROM verification_case
                 WHERE user_account_id = $1 AND case_kind = $2
                 ORDER BY created_at DESC LIMIT 1`;
    const result = client
      ? await client.query<CaseRow>(sql, [userAccountId, kind])
      : await query<CaseRow>(sql, [userAccountId, kind]);
    return result.rows[0] ?? null;
  }

  private async createCase(
    client: PoolClient,
    input: {
      userAccountId: string;
      kind: ApplicantCaseKind;
      partyType: "natural_person" | "legal_entity" | "representative_authority";
      partyId: string;
      provider: string | null;
      status: string;
    },
  ): Promise<string> {
    const id = randomUUID();
    await client.query(
      `INSERT INTO verification_case (
         verification_case_id, party_type, party_id, user_account_id, case_kind,
         provider, status, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,NOW(),NOW())`,
      [id, input.partyType, input.partyId, input.userAccountId, input.kind, input.provider, input.status],
    );
    return id;
  }

  private async recordCheck(
    client: PoolClient,
    input: {
      caseId: string;
      purpose: string;
      operation: string | null;
      result: string;
      payloadRef: string | null;
    },
  ): Promise<void> {
    await client.query(
      `INSERT INTO verification_check (
         verification_check_id, verification_case_id, check_purpose, provider_operation,
         result, provider_payload_ref, recorded_at
       ) VALUES ($1,$2,$3,$4,$5,$6,NOW())`,
      [randomUUID(), input.caseId, input.purpose, input.operation, input.result, input.payloadRef],
    );
  }

  /** Open (or reuse) the Iranian individual case while the applicant may still act. */
  private async actionableIranianCase(client: PoolClient, userAccountId: string): Promise<string> {
    await this.lockApplicantCase(client, userAccountId, "iranian_individual_kyc");
    const existing = await this.latestCase(client, userAccountId, "iranian_individual_kyc");
    if (existing && !APPLICANT_ACTIONABLE.has(existing.status)) {
      throw caseClosedError(existing.status);
    }
    if (existing) return existing.verification_case_id;
    return this.createCase(client, {
      userAccountId,
      kind: "iranian_individual_kyc",
      partyType: "natural_person",
      partyId: userAccountId,
      provider: "finnotech",
      status: "in_progress",
    });
  }

  private async assertIranianCaseActionable(userAccountId: string): Promise<void> {
    const existing = await this.latestCase(null, userAccountId, "iranian_individual_kyc");
    if (existing && !APPLICANT_ACTIONABLE.has(existing.status)) {
      throw caseClosedError(existing.status);
    }
  }

  private async primaryMobile(userAccountId: string) {
    const { rows } = await query<{
      mobile_contact_id: string;
      e164_number: string;
      ownership_match_status: string;
      access_verified_at: Date | null;
    }>(
      `SELECT mobile_contact_id, e164_number, ownership_match_status, access_verified_at
       FROM mobile_contact WHERE user_account_id = $1
       ORDER BY is_primary DESC, recorded_at ASC LIMIT 1`,
      [userAccountId],
    );
    return rows[0] ?? null;
  }

  private async nationalId(userAccountId: string): Promise<string | null> {
    const { rows } = await query<{ national_id_number: string }>(
      `SELECT national_id_number FROM iranian_national_identity WHERE user_account_id = $1`,
      [userAccountId],
    );
    return rows[0]?.national_id_number ?? null;
  }

  /** Step 1 (D-140 §1): Shahkar national-ID / mobile ownership match. */
  async startOwnershipMatch(userAccountId: string) {
    await this.requireCategory(userAccountId, "iranian_individual");
    await this.assertIranianCaseActionable(userAccountId);
    const [nationalCode, mobile] = await Promise.all([
      this.nationalId(userAccountId),
      this.primaryMobile(userAccountId),
    ]);
    if (!nationalCode || !mobile) {
      throw new BadRequestException({
        code: "MOBILE_NOT_RECORDED",
        message: "A national ID and a recorded mobile are required before the ownership match",
      });
    }
    if (mobile.ownership_match_status === "matched") {
      return { ownershipMatchStatus: "matched" as const, alreadyMatched: true };
    }

    let outcome;
    try {
      outcome = await shahkarVerify({ mobileE164: mobile.e164_number, nationalCode });
    } catch (err) {
      if (err instanceof FinnotechServiceUnavailable) throw providerUnavailable();
      throw err;
    }

    await withTransaction(async (client) => {
      const caseId = await this.actionableIranianCase(client, userAccountId);
      await this.recordCheck(client, {
        caseId,
        purpose: "national_id_mobile_ownership",
        operation: "shahkar_verify",
        result: outcome.outcome,
        payloadRef: outcome.trackId,
      });
      await client.query(
        `UPDATE mobile_contact SET ownership_match_status = $2 WHERE mobile_contact_id = $1`,
        [mobile.mobile_contact_id, outcome.outcome],
      );
      await client.query(
        `UPDATE verification_case SET updated_at = NOW() WHERE verification_case_id = $1`,
        [caseId],
      );
    });
    return { ownershipMatchStatus: outcome.outcome, alreadyMatched: false };
  }

  /** Step 2 (D-139 §1): send a Hamsu-generated code to the matched mobile via Finnotext. */
  async startMobilePossession(userAccountId: string) {
    await this.requireCategory(userAccountId, "iranian_individual");
    await this.assertIranianCaseActionable(userAccountId);
    const mobile = await this.primaryMobile(userAccountId);
    if (!mobile || mobile.ownership_match_status !== "matched") {
      throw new BadRequestException({
        code: "OWNERSHIP_REQUIRED",
        message: "Mobile possession verification requires a matched ownership check first",
      });
    }
    if (mobile.access_verified_at) {
      return { alreadyVerified: true as const };
    }

    let issued;
    try {
      issued = await this.otp.issueNewChallenge(
        { purpose: SMS_ACCESS_PURPOSE, userAccountId, deliveryAddress: "" },
        "sms_access",
        async (code) => {
          const sent = await sendFinnotextOtp({
            mobileE164: mobile.e164_number,
            message: `کد تأیید همسو: ${code}`,
          });
          return { delivered: sent.accepted };
        },
      );
    } catch (err) {
      if (err instanceof FinnotechServiceUnavailable) throw providerUnavailable();
      throw err;
    }
    if (!issued.delivered) {
      throw new ServiceUnavailableException({
        code: "SMS_NOT_SENT",
        message: "The verification SMS could not be sent. Try again later.",
      });
    }
    return {
      alreadyVerified: false as const,
      challengeId: issued.challengeId,
      expiresAt: issued.expiresAt,
      resendAvailableAt: issued.resendAvailableAt,
    };
  }

  async completeMobilePossession(userAccountId: string, challengeId: string, code: string) {
    await this.requireCategory(userAccountId, "iranian_individual");
    const challenge = await this.otp.loadById(challengeId);
    if (!challenge || challenge.user_account_id !== userAccountId || challenge.purpose !== SMS_ACCESS_PURPOSE) {
      throw new BadRequestException({ code: "VALIDATION", message: "Challenge invalid" });
    }
    await this.otp.verifyOpenChallenge({ challengeId, expectedPurpose: SMS_ACCESS_PURPOSE, code: code.trim() });
    await withTransaction(async (client) => {
      const caseId = await this.actionableIranianCase(client, userAccountId);
      // Possession and delivery are recorded. Recovery use is a separate decision.
      await client.query(
        `UPDATE mobile_contact
         SET access_verified_at = COALESCE(access_verified_at, NOW()), sms_delivery_supported = TRUE
         WHERE user_account_id = $1 AND ownership_match_status = 'matched'`,
        [userAccountId],
      );
      await this.recordCheck(client, {
        caseId,
        purpose: "sms_access",
        operation: "finnotext_otp",
        result: "passed",
        payloadRef: challengeId,
      });
      await client.query(
        `UPDATE verification_case SET updated_at = NOW() WHERE verification_case_id = $1`,
        [caseId],
      );
    });
    return { accessVerified: true as const };
  }

  /**
   * Step 3 (D-118 / D-140 §3): Visual KYC. A stored provider result routes the case
   * to human review (D-119). Provider failure is temporary unavailability (D-120).
   */
  async submitVisualKyc(
    userAccountId: string,
    input: { video: Buffer; contentType: string; birthDate: string; serialNumber: string },
  ) {
    await this.requireCategory(userAccountId, "iranian_individual");
    if (!/^\d{4}\/\d{2}\/\d{2}$/.test(input.birthDate)) {
      throw new BadRequestException({ code: "VALIDATION", message: "Birth date must be yyyy/mm/dd", field: "birthDate" });
    }
    const serialNumber = input.serialNumber.trim().toUpperCase();
    if (!/^[A-Z0-9]{6,16}$/.test(serialNumber)) {
      throw new BadRequestException({ code: "VALIDATION", message: "National card serial is invalid", field: "serialNumber" });
    }
    if (!input.video.length || !/^video\//.test(input.contentType)) {
      throw new BadRequestException({ code: "VIDEO_INVALID", message: "A recorded video is required" });
    }
    if (input.video.length > VISUAL_KYC_VIDEO_MAX_BYTES) {
      throw new BadRequestException({ code: "VIDEO_TOO_LARGE", message: "The video must be at most 5 MB" });
    }

    const mobile = await this.primaryMobile(userAccountId);
    if (!mobile || mobile.ownership_match_status !== "matched" || !mobile.access_verified_at) {
      throw new BadRequestException({
        code: "PREREQUISITES_INCOMPLETE",
        message: "Visual KYC requires a matched ownership check and verified mobile possession",
      });
    }
    const nationalCode = await this.nationalId(userAccountId);
    if (!nationalCode) {
      throw new BadRequestException({ code: "NATIONAL_ID_REQUIRED", message: "A national ID is required" });
    }
    await this.assertIranianCaseActionable(userAccountId);

    if (this.visualInFlight.has(userAccountId)) {
      throw new ConflictException({ code: "SUBMISSION_IN_PROGRESS", message: "A video is already being processed" });
    }
    this.visualInFlight.add(userAccountId);
    try {
      let outcome;
      try {
        outcome = await compareLiveVideoWithNationalCard({
          video: input.video,
          contentType: input.contentType,
          nationalCode,
          birthDate: input.birthDate,
          serialNumber,
        });
      } catch (err) {
        if (err instanceof FinnotechServiceUnavailable) throw providerUnavailable();
        throw err;
      }

      return await withTransaction(async (client) => {
        const caseId = await this.actionableIranianCase(client, userAccountId);
        if (outcome.outcome === "temporarily_unavailable") {
          await this.recordCheck(client, {
            caseId,
            purpose: "visual_kyc",
            operation: "compare_live_video_with_national_card",
            result: "technical_failure",
            payloadRef: outcome.trackId,
          });
          return { kind: "unavailable" as const };
        }
        // Scores are provider evidence for human review only (D-119); kept as decimal strings.
        await this.recordCheck(client, {
          caseId,
          purpose: "visual_kyc",
          operation: "compare_live_video_with_national_card",
          result: "pending",
          payloadRef: JSON.stringify({ trackId: outcome.trackId, ...outcome.evidence }),
        });
        await client.query(
          `UPDATE verification_case SET status = 'under_review', updated_at = NOW()
           WHERE verification_case_id = $1`,
          [caseId],
        );
        return { kind: "stored" as const };
      }).then((result) => {
        if (result.kind === "unavailable") {
          throw new HttpException(
            {
              code: "VISUAL_KYC_TEMPORARILY_UNAVAILABLE",
              message: "Visual KYC is temporarily unavailable. Try again later. This is not a rejection.",
            },
            HttpStatus.SERVICE_UNAVAILABLE,
          );
        }
        return { caseStatus: "under_review" as const };
      });
    } finally {
      this.visualInFlight.delete(userAccountId);
    }
  }

  /**
   * Legal entity: company KYB and signing authority are submitted for manual review as
   * independent cases. Finnotech KYB calls stay closed until a company identifier is approved.
   */
  async submitCompanyVerification(userAccountId: string) {
    await this.requireCategory(userAccountId, "legal_entity_operator");
    const org = await query<{ organization_id: string }>(
      `SELECT organization_id FROM organization_operator WHERE user_account_id = $1`,
      [userAccountId],
    );
    const organizationId = org.rows[0]?.organization_id;
    if (!organizationId) {
      throw new BadRequestException({ code: "ORGANIZATION_REQUIRED", message: "No organization is recorded for this account" });
    }

    return withTransaction(async (client) => {
      const company = await this.submitForReview(client, {
        userAccountId,
        kind: "company_kyb",
        partyType: "legal_entity",
        partyId: organizationId,
        purpose: "company_info",
      });
      // CEO relationship is reviewed separately from company evidence and signing authority.
      const ceo = await this.submitForReview(client, {
        userAccountId,
        kind: "ceo_kyc",
        partyType: "legal_entity",
        partyId: organizationId,
        purpose: "ceo_relationship",
      });

      await this.lockApplicantCase(client, userAccountId, "authority");
      const latestAuthority = await this.latestCase(client, userAccountId, "authority");
      let authorityStatus = latestAuthority?.status ?? null;
      if (!latestAuthority || latestAuthority.status === "correction_required") {
        let partyId: string;
        if (latestAuthority) {
          const party = await client.query<{ party_id: string }>(
            `SELECT party_id FROM verification_case WHERE verification_case_id = $1`,
            [latestAuthority.verification_case_id],
          );
          partyId = party.rows[0].party_id;
        } else {
          partyId = randomUUID();
          // Pending authority evidence only: not active, not a representative change, no signing power.
          await client.query(
            `INSERT INTO representative_authority (
               representative_authority_id, organization_id, user_account_id, status,
               is_active_v1, signing_authority_status, created_at, updated_at
             ) VALUES ($1,$2,$3,'pending',FALSE,'pending',NOW(),NOW())`,
            [partyId, organizationId, userAccountId],
          );
        }
        authorityStatus = await this.moveToReview(client, latestAuthority, {
          userAccountId,
          kind: "authority",
          partyType: "representative_authority",
          partyId,
          purpose: "signing_authority",
        });
      }
      return { companyKybStatus: company, ceoStatus: ceo, authorityStatus };
    });
  }

  private async submitForReview(
    client: PoolClient,
    input: {
      userAccountId: string;
      kind: ApplicantCaseKind;
      partyType: "natural_person" | "legal_entity" | "representative_authority";
      partyId: string;
      purpose: string;
    },
  ): Promise<string> {
    await this.lockApplicantCase(client, input.userAccountId, input.kind);
    const latest = await this.latestCase(client, input.userAccountId, input.kind);
    if (latest && !APPLICANT_ACTIONABLE.has(latest.status)) return latest.status;
    return this.moveToReview(client, latest, input);
  }

  private async moveToReview(
    client: PoolClient,
    latest: CaseRow | null,
    input: {
      userAccountId: string;
      kind: ApplicantCaseKind;
      partyType: "natural_person" | "legal_entity" | "representative_authority";
      partyId: string;
      purpose: string;
    },
  ): Promise<string> {
    let caseId: string;
    if (latest) {
      caseId = latest.verification_case_id;
      await client.query(
        `UPDATE verification_case SET status = 'under_review', updated_at = NOW() WHERE verification_case_id = $1`,
        [caseId],
      );
    } else {
      caseId = await this.createCase(client, {
        userAccountId: input.userAccountId,
        kind: input.kind,
        partyType: input.partyType,
        partyId: input.partyId,
        provider: null,
        status: "under_review",
      });
    }
    await this.recordCheck(client, {
      caseId,
      purpose: input.purpose,
      operation: null,
      result: "pending",
      payloadRef: null,
    });
    return "under_review";
  }

  /**
   * Non-Iranian individual: record the passport (country + number uniqueness,
   * kyc-eligibility.md §5) and open separate identity and mobile support reviews.
   */
  async submitPassport(userAccountId: string, input: { countryOfIssuance: string; passportNumber: string }) {
    await this.requireCategory(userAccountId, "non_iranian_individual");
    const country = input.countryOfIssuance.trim().toUpperCase();
    const number = input.passportNumber.trim().toUpperCase().replace(/\s+/g, "");
    if (!/^[A-Z]{2,3}$/.test(country)) {
      throw new BadRequestException({ code: "VALIDATION", message: "Country of issuance is invalid", field: "countryOfIssuance" });
    }
    if (!/^[A-Z0-9]{5,20}$/.test(number)) {
      throw new BadRequestException({ code: "VALIDATION", message: "Passport number is invalid", field: "passportNumber" });
    }
    try {
      return await withTransaction(async (client) => {
        await this.lockApplicantCase(client, userAccountId, "non_iranian_identity");
        const latest = await this.latestCase(client, userAccountId, "non_iranian_identity");
        if (latest && !APPLICANT_ACTIONABLE.has(latest.status)) throw caseClosedError(latest.status);

        const dup = await client.query(
          `SELECT 1 FROM passport_document
           WHERE country_of_issuance = $1 AND passport_number = $2
             AND is_current = TRUE AND superseded_at IS NULL AND user_account_id <> $3
           LIMIT 1`,
          [country, number, userAccountId],
        );
        if (dup.rows[0]) {
          throw new ConflictException({ code: "DUPLICATE_PASSPORT", message: "This passport cannot be used for this account" });
        }
        await client.query(
          `UPDATE passport_document SET is_current = FALSE, superseded_at = NOW()
           WHERE user_account_id = $1 AND is_current = TRUE`,
          [userAccountId],
        );
        await client.query(
          `INSERT INTO passport_document (
             passport_document_id, user_account_id, country_of_issuance, passport_number, is_current, created_at
           ) VALUES ($1,$2,$3,$4,TRUE,NOW())`,
          [randomUUID(), userAccountId, country, number],
        );
        const identityStatus = await this.moveToReview(client, latest, {
          userAccountId,
          kind: "non_iranian_identity",
          partyType: "natural_person",
          partyId: userAccountId,
          purpose: "support_identity_review",
        });

        let mobileStatus: string | null = null;
        const mobile = await client.query(`SELECT 1 FROM mobile_contact WHERE user_account_id = $1 LIMIT 1`, [userAccountId]);
        if (mobile.rows[0]) {
          mobileStatus = await this.submitForReview(client, {
            userAccountId,
            kind: "non_iranian_mobile",
            partyType: "natural_person",
            partyId: userAccountId,
            purpose: "support_mobile_review",
          });
        }
        return { identityStatus, mobileStatus };
      });
    } catch (err) {
      if ((err as { code?: string })?.code === "23505") {
        throw new ConflictException({ code: "DUPLICATE_PASSPORT", message: "This passport cannot be used for this account" });
      }
      throw err;
    }
  }
}
