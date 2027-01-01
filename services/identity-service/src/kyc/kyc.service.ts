import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from "@nestjs/common";
import { checkFile, FileRefused } from "@hamsu/shared";
import type { PoolClient } from "pg";
import { randomUUID } from "crypto";
import { lockApplicant } from "../category/category-correction";
import { query, queryOn, withTransaction } from "../db";
import { OtpChallengeService } from "../otp/otp-challenge.service";
import {
  FinnotechServiceUnavailable,
  VISUAL_KYC_VIDEO_MAX_BYTES,
  authorizedSignatories,
  boardMembers,
  companyInfo,
  compareLiveVideoWithNationalCard,
  matchLegalIdWithMembers,
  shahkarVerify,
  type LookupOutcome,
} from "./finnotech-kyc.client";
import { identityFinnotechServiceReady } from "../finnotech-runtime";
import { COMPANY_CASE_REJECTED } from "../participation/representative-activation";
import { serviceDisrupted, submissionReceived } from "../outbox/identity-notice";
import { requireIdentityConsent } from "../legal/identity-consent";
import { inquireWithVideo } from "./identity-inquiry";
import { inClosedHours, withProviderCall } from "./provider-call";
import { accessCodeSmsReady, sendAccessCode } from "../sms/access-code-sms";
import { noSmsForTestAccount } from "../sms/test-account-guard";
import { requireIdentityTestCode } from "../participation/identity-test-window";
import { foreignCompanyStatus } from "./foreign-company.status";
import { acceptedFile, beginFile, fileLost, fileStored, giveUpStaleFiles, storeFile, type IdentityFile } from "./identity-documents";
import { normalizeIranianMobile, toLatinDigits } from "../validation/iran";
import { COUNTRY_CODES, isIsoDate, isPastIsoDate } from "../validation/legal-entity";

export type PassportInput = {
  countryOfIssuance: string;
  passportNumber: string;
  legalName: string;
  nationalities: string[];
  birthDate: string;
  expiresOn: string;
};

/** Today in Tehran: a passport is valid until the end of its last day there (D-229). */
const tehranToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tehran" }).format(new Date());

const passportError = (field: keyof PassportInput, message: string, code = "VALIDATION") => new BadRequestException({ code, message, field });

/** The passport as it is stored, or the first field of the form that is wrong. */
export function readPassport(input: PassportInput): PassportInput {
  const countryOfIssuance = input.countryOfIssuance.trim().toUpperCase();
  const passportNumber = input.passportNumber.trim().toUpperCase().replace(/\s+/g, "");
  const legalName = input.legalName.normalize("NFC").trim().replace(/\s+/g, " ");
  const nationalities = [...new Set(input.nationalities.map((code) => code.trim().toUpperCase()))];
  if (legalName.length > 200 || !/\p{L}/u.test(legalName) || /[\p{N}<>]|(?!\u200c)\p{C}/u.test(legalName)) {
    throw passportError("legalName", "Name is invalid");
  }
  // An Iranian citizen uses the Iranian path, whatever other nationality they hold (OD-099).
  if (nationalities.includes("IR")) {
    throw passportError("nationalities", "An Iranian citizen uses the Iranian path", "IRANIAN_PATH_REQUIRED");
  }
  if (!nationalities.length || nationalities.length > 5 || !nationalities.every((code) => COUNTRY_CODES.has(code))) {
    throw passportError("nationalities", "Nationality is invalid");
  }
  if (!isPastIsoDate(input.birthDate)) throw passportError("birthDate", "Birth date is invalid");
  // One spelling per country: "DE" and "DEU" would let one passport be recorded twice (D-172).
  // An Iranian passport is no evidence of its own: the national code is (D-172).
  if (!COUNTRY_CODES.has(countryOfIssuance) || countryOfIssuance === "IR") {
    throw passportError("countryOfIssuance", "Country of issuance is invalid");
  }
  if (!/^[A-Z0-9]{5,20}$/.test(passportNumber)) throw passportError("passportNumber", "Passport number is invalid");
  if (!isIsoDate(input.expiresOn) || input.expiresOn <= input.birthDate) throw passportError("expiresOn", "Expiry date is invalid");
  if (input.expiresOn < tehranToday()) throw passportError("expiresOn", "The passport has expired", "PASSPORT_EXPIRED");
  return { countryOfIssuance, passportNumber, legalName, nationalities, birthDate: input.birthDate, expiresOn: input.expiresOn };
}

/** Case kinds the Main journeys create (data-models.md §2.5). */
export type ApplicantCaseKind =
  | "iranian_individual_kyc"
  | "company_kyb"
  | "ceo_kyc"
  | "authority"
  | "non_iranian_identity"
  | "non_iranian_mobile";

const CATEGORY_OF_CASE: Record<ApplicantCaseKind, string> = {
  iranian_individual_kyc: "iranian_individual",
  non_iranian_identity: "non_iranian_individual",
  non_iranian_mobile: "non_iranian_individual",
  company_kyb: "legal_entity_operator",
  ceo_kyc: "legal_entity_operator",
  authority: "legal_entity_operator",
};

/** OTP purpose for mobile possession (SMS access, data-models.md §2.5A). */
export const SMS_ACCESS_PURPOSE = "sms_access";

/** Statuses in which the applicant may still act on a case. */
export const APPLICANT_ACTIONABLE = new Set(["not_started", "in_progress", "correction_required"]);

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

function identifiersLocked(): ConflictException {
  return new ConflictException({
    code: "IDENTIFIERS_LOCKED",
    message: "The company identifiers cannot change after a corporate case was submitted",
  });
}

/**
 * Whose identity the personal steps prove, and the case that holds the evidence: a person's own, or for a
 * company the person named as its CEO, on the CEO case (D-282, TD-041).
 */
type Subject = { kind: "iranian_individual_kyc" | "ceo_kyc"; nationalCode: string | null };

/** A company account can name another number each time, so its failed matches are limited. */
const REPRESENTATIVE_MISMATCH_LIMIT = 5;

function subjectChanged(): ConflictException {
  return new ConflictException({
    code: "IDENTITY_DATA_CHANGED",
    message: "The national code or the mobile changed while this step was running. Start the step again.",
  });
}

/** Provider operation names recorded on each corporate check. */
const OPERATION_NAMES: Record<string, string> = {
  company_registration: "kyb_company_info",
  ceo_board_listing: "kyb_board_members",
  ceo_member_match: "kyb_match_legal_id_with_members",
  authorized_signatory_listing: "kyb_authorized_signatories",
};

/**
 * Check result for a KYB lookup. A found company is `passed`; a listing is `matched` or
 * `mismatched` for the CEO's national code. Refusals are `indeterminate`; malformed bodies,
 * 401s, timeouts and 5xx are `technical_failure` and keep the case open for retry.
 * None of these approves a case.
 */
function lookupResult(purpose: string, outcome: LookupOutcome<unknown>, ceoNationalCode: string): string {
  if (outcome.outcome === "technical_failure") return "technical_failure";
  if (outcome.outcome !== "found") return "indeterminate";
  const facts = outcome.facts as Record<string, unknown>;
  if (purpose === "company_registration") return "passed";
  if (purpose === "ceo_member_match") return facts.isMatched === true ? "matched" : "mismatched";
  const people = (purpose === "ceo_board_listing" ? facts.boardMembers : facts.holders) as { nationalId: string }[];
  return people.some((p) => p.nationalId === ceoNationalCode) ? "matched" : "mismatched";
}

/** Whether the newest `ceo_board_listing` result answers for the identifiers of now. `pending`: they changed since. */
export const boardListingFinished = (result: string | null | undefined): boolean =>
  result != null && result !== "technical_failure" && result !== "pending";

const passportRequired = () => new ConflictException({ code: "PASSPORT_REQUIRED", message: "Submit the passport details first" });

export function caseClosedError(status: string): HttpException {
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
 * Ownership, possession and Visual KYC stay separate checks. Company registration, the CEO's
 * board listing and member match, and signing authority are separate provider-backed checks on
 * independent cases. Provider results are evidence for human review: no step approves a case,
 * and nothing here computes eligibility (D-119, D-138 inactive).
 */
@Injectable()
export class KycService {
  /** Replaced in tests. */
  now = () => new Date();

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
    await lockApplicant(client, userAccountId, kind);
    // A correction of the category (D-348) takes the same locks, so what is read here stays until this transaction ends.
    const { rows } = await client.query<{ category: string }>(
      `SELECT account_category AS category FROM user_account WHERE user_account_id = $1`, [userAccountId]);
    if (rows[0]?.category !== CATEGORY_OF_CASE[kind]) throw subjectChanged();
  }

  private async subject(userAccountId: string, client?: PoolClient): Promise<Subject> {
    const sql = `SELECT u.account_category, i.national_id_number, op.ceo_national_code
                 FROM user_account u
                 LEFT JOIN iranian_national_identity i USING (user_account_id)
                 LEFT JOIN organization_operator op USING (user_account_id)
                 WHERE u.user_account_id = $1`;
    type Row = { account_category: string; national_id_number: string | null; ceo_national_code: string | null };
    const { rows } = client ? await client.query<Row>(sql, [userAccountId]) : await query<Row>(sql, [userAccountId]);
    const row = rows[0];
    if (row?.account_category === "iranian_individual") return { kind: "iranian_individual_kyc", nationalCode: row.national_id_number };
    if (row?.account_category !== "legal_entity_operator") {
      throw new BadRequestException({ code: "CATEGORY_MISMATCH", message: "This verification step does not apply to this account" });
    }
    if (!row.ceo_national_code) {
      throw new BadRequestException({
        code: "COMPANY_IDENTIFIERS_REQUIRED",
        message: "The company verification must be submitted before the representative's own identity",
      });
    }
    return { kind: "ceo_kyc", nationalCode: row.ceo_national_code };
  }

  private async latestCase(
    client: PoolClient | null,
    userAccountId: string,
    kind: ApplicantCaseKind,
  ): Promise<CaseRow | null> {
    const sql = `SELECT verification_case_id, status, case_kind FROM verification_case
                 WHERE user_account_id = $1 AND case_kind = $2 AND status <> 'closed'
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
  ): Promise<string> {
    const id = randomUUID();
    await client.query(
      `INSERT INTO verification_check (
         verification_check_id, verification_case_id, check_purpose, provider_operation,
         result, provider_payload_ref, recorded_at
       ) VALUES ($1,$2,$3,$4,$5,$6,clock_timestamp())`,
      [id, input.caseId, input.purpose, input.operation, input.result, input.payloadRef],
    );
    return id;
  }

  /**
   * Open (or reuse) the case of the personal steps while the applicant may still act, and hold it. The CEO
   * case is opened by the company submission that recorded the national code.
   */
  private async actionablePersonalCase(client: PoolClient, userAccountId: string, kind: Subject["kind"]): Promise<string> {
    await this.lockApplicantCase(client, userAccountId, kind);
    const existing = await this.latestCase(client, userAccountId, kind);
    if (existing) await this.assertPersonalStepsOpen(existing, userAccountId, client);
    if (existing) return existing.verification_case_id;
    if (kind !== "iranian_individual_kyc") throw subjectChanged();
    return this.createCase(client, {
      userAccountId,
      kind,
      partyType: "natural_person",
      partyId: userAccountId,
      provider: "finnotech",
      status: "in_progress",
    });
  }

  private async assertPersonalCaseActionable(userAccountId: string, kind: Subject["kind"]): Promise<void> {
    const existing = await this.latestCase(null, userAccountId, kind);
    if (existing) await this.assertPersonalStepsOpen(existing, userAccountId);
  }

  /**
   * The personal steps are open while the applicant may act on the case. An approved CEO case without the
   * person's evidence keeps them open too, and stays approved. A rejected case of the company closes them.
   */
  private async assertPersonalStepsOpen(existing: CaseRow, userAccountId: string, client?: PoolClient): Promise<void> {
    const actionable = APPLICANT_ACTIONABLE.has(existing.status);
    if (existing.case_kind === "ceo_kyc" && (actionable || existing.status === "approved")) {
      const sql = `SELECT ceo_identity_evidence_at IS NULL AS missing, ${COMPANY_CASE_REJECTED} AS rejected
        FROM organization_operator WHERE user_account_id = $1`;
      type Row = { missing: boolean; rejected: boolean };
      const { rows } = client ? await client.query<Row>(sql, [userAccountId]) : await query<Row>(sql, [userAccountId]);
      if (rows[0]?.rejected) throw caseClosedError("rejected");
      if (rows[0]?.missing) return;
    }
    if (actionable) return;
    throw caseClosedError(existing.status);
  }

  private async primaryMobile(userAccountId: string, client?: PoolClient) {
    const sql = `SELECT mobile_contact_id, e164_number, ownership_match_status, access_verified_at, recorded_at
                 FROM mobile_contact WHERE user_account_id = $1
                 ORDER BY is_primary DESC, recorded_at ASC LIMIT 1`;
    type Row = {
      mobile_contact_id: string;
      e164_number: string;
      ownership_match_status: string;
      access_verified_at: Date | null;
      recorded_at: Date;
    };
    const { rows } = client ? await client.query<Row>(sql, [userAccountId]) : await query<Row>(sql, [userAccountId]);
    return rows[0] ?? null;
  }

  private async assertMayTryNumber(userAccountId: string): Promise<void> {
    const { rows } = await query<{ n: string }>(
      `SELECT count(*) AS n FROM verification_check k JOIN verification_case c USING (verification_case_id)
       WHERE c.user_account_id = $1 AND c.case_kind = 'ceo_kyc' AND k.check_purpose = 'national_id_mobile_ownership'
         AND k.result IN ('mismatched', 'indeterminate') AND k.recorded_at > NOW() - INTERVAL '24 hours'`,
      [userAccountId],
    );
    if (Number(rows[0].n) >= REPRESENTATIVE_MISMATCH_LIMIT) {
      throw new HttpException(
        { code: "TOO_MANY_ATTEMPTS", message: "Too many numbers were tried. Try again tomorrow." },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /**
   * Stores the representative's number once it matched. Another number starts the proof again: neither the
   * confirmed code nor the video of the earlier one counts for it. The caller holds the CEO case.
   */
  private async storeMatchedNumber(client: PoolClient, userAccountId: string, e164: string): Promise<void> {
    await client.query(`DELETE FROM mobile_contact WHERE user_account_id = $1`, [userAccountId]);
    // The time is taken while the case is held: a code issued before it belongs to the earlier number.
    await client.query(
      `INSERT INTO mobile_contact (mobile_contact_id, user_account_id, e164_number, country_code, recorded_at, ownership_match_status)
       VALUES ($1,$2,$3,'IR',$4,'matched')`,
      [randomUUID(), userAccountId, e164, new Date()],
    );
    await client.query(`UPDATE organization_operator SET ceo_identity_evidence_at = NULL WHERE user_account_id = $1`, [userAccountId]);
  }

  /**
   * Step 1 (D-140 §1): Shahkar national-ID / mobile ownership match. A person's number was recorded at
   * registration. The representative of a company gives their own here, and it is stored only when it matches,
   * so nobody can hold a number that is not theirs.
   */
  async startOwnershipMatch(userAccountId: string, newMobile?: string) {
    const { kind, nationalCode } = await this.subject(userAccountId);
    await this.assertPersonalCaseActionable(userAccountId, kind);
    const given = newMobile === undefined ? null : normalizeIranianMobile(toLatinDigits(newMobile));
    if (newMobile !== undefined && (kind !== "ceo_kyc" || !given)) {
      throw new BadRequestException({ code: "VALIDATION", message: "The mobile number is not valid here", field: "mobile" });
    }
    return withProviderCall(userAccountId, "mobile_match", (asks) => this.matchOwnership(userAccountId, kind, nationalCode, given, asks));
  }

  private async matchOwnership(
    userAccountId: string, kind: Subject["kind"], nationalCode: string | null, given: string | null, asks: () => Promise<void>,
  ) {
    const mobile = await this.primaryMobile(userAccountId);
    const number = given ?? mobile?.e164_number;
    if (!nationalCode || !number) {
      throw new BadRequestException({
        code: "MOBILE_NOT_RECORDED",
        message: "A national ID and a recorded mobile are required before the ownership match",
      });
    }
    if (mobile?.e164_number === number && mobile.ownership_match_status === "matched") {
      return { ownershipMatchStatus: "matched" as const, alreadyMatched: true };
    }
    // A finished match is not asked again. Before a new one the number and the national code leave only with consent (D-347).
    await requireIdentityConsent(userAccountId, "identity_video");
    if (given) await this.assertMayTryNumber(userAccountId);
    await asks();

    let outcome;
    try {
      outcome = await shahkarVerify({ mobileE164: number, nationalCode });
    } catch (err) {
      if (err instanceof FinnotechServiceUnavailable) throw providerUnavailable();
      throw err;
    }

    await withTransaction(async (client) => {
      const caseId = await this.actionablePersonalCase(client, userAccountId, kind);
      if ((await this.subject(userAccountId, client)).nationalCode !== nationalCode) throw subjectChanged();
      await this.recordCheck(client, {
        caseId,
        purpose: "national_id_mobile_ownership",
        operation: "shahkar_verify",
        result: outcome.outcome,
        payloadRef: outcome.trackId,
      });
      if (!given) {
        await client.query(
          `UPDATE mobile_contact SET ownership_match_status = $2 WHERE mobile_contact_id = $1`,
          [mobile!.mobile_contact_id, outcome.outcome],
        );
      } else if (outcome.outcome === "matched") {
        await this.storeMatchedNumber(client, userAccountId, given);
      }
      await client.query(
        `UPDATE verification_case SET updated_at = NOW() WHERE verification_case_id = $1`,
        [caseId],
      );
    });
    return { ownershipMatchStatus: outcome.outcome, alreadyMatched: false };
  }

  /** Step 2 (D-139 §1): send a Hamsu-generated code to the matched mobile through notification-service. */
  async startMobilePossession(userAccountId: string) {
    const { kind } = await this.subject(userAccountId);
    await this.assertPersonalCaseActionable(userAccountId, kind);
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

    if (!accessCodeSmsReady()) throw providerUnavailable();
    // Before a code is stored: a test account's number is invented and gets nothing.
    if (await noSmsForTestAccount(userAccountId)) {
      throw new ServiceUnavailableException({ code: "SMS_NOT_SENT", message: "A test account receives no SMS" });
    }
    const issued = await this.otp.issueThroughSender(
      {
        purpose: SMS_ACCESS_PURPOSE, userAccountId, deliveryAddress: "",
        alsoRequire: (client) => requireIdentityTestCode(client, userAccountId, SMS_ACCESS_PURPOSE),
      },
      async (code, messageKey) => {
        // The number is read again after the code was stored, while the case is held. A number recorded
        // later is newer than the code, which then no longer confirms it.
        const current = await withTransaction(async (client) => {
          await this.lockApplicantCase(client, userAccountId, kind);
          return this.primaryMobile(userAccountId, client);
        });
        if (current?.mobile_contact_id !== mobile.mobile_contact_id) return "refused";
        return sendAccessCode({ messageKey, mobileE164: mobile.e164_number, code });
      },
    );
    if (issued.outcome === "refused" || issued.outcome === "unavailable") {
      throw new ServiceUnavailableException({
        code: "SMS_NOT_SENT",
        message: "The verification SMS could not be sent. Try again later.",
      });
    }
    return {
      alreadyVerified: false as const,
      /** `unknown`: the message may or may not have been sent; the code is valid if it arrived. */
      sendOutcome: issued.outcome,
      challengeId: issued.challengeId,
      expiresAt: issued.expiresAt,
      resendAvailableAt: issued.resendAvailableAt,
    };
  }

  async completeMobilePossession(userAccountId: string, challengeId: string, code: string) {
    const { kind } = await this.subject(userAccountId);
    const challenge = await this.otp.loadById(challengeId);
    if (!challenge || challenge.user_account_id !== userAccountId || challenge.purpose !== SMS_ACCESS_PURPOSE) {
      throw new BadRequestException({ code: "VALIDATION", message: "Challenge invalid" });
    }
    await this.otp.verifyOpenChallenge({ challengeId, expectedPurpose: SMS_ACCESS_PURPOSE, code: code.trim() });
    await withTransaction(async (client) => {
      const caseId = await this.actionablePersonalCase(client, userAccountId, kind);
      // Possession and delivery are recorded. Recovery use is a separate decision.
      const confirmed = await client.query(
        `UPDATE mobile_contact
         SET access_verified_at = COALESCE(access_verified_at, NOW()), sms_delivery_supported = TRUE
         WHERE user_account_id = $1 AND ownership_match_status = 'matched' AND recorded_at <= $2`,
        [userAccountId, challenge.created_at],
      );
      if (confirmed.rowCount === 0) throw subjectChanged();
      await this.recordCheck(client, {
        caseId,
        purpose: "sms_access",
        operation: "access_code_sms",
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
    input: { video: Buffer; contentType: string; filename: string; birthDate: string; serialNumber: string },
  ) {
    const { kind, nationalCode } = await this.subject(userAccountId);
    if (!/^\d{4}\/\d{2}\/\d{2}$/.test(input.birthDate)) {
      throw new BadRequestException({ code: "VALIDATION", message: "Birth date must be yyyy/mm/dd", field: "birthDate" });
    }
    const serialNumber = input.serialNumber.trim().toUpperCase();
    if (!/^[A-Z0-9]{6,16}$/.test(serialNumber)) {
      throw new BadRequestException({ code: "VALIDATION", message: "National card serial is invalid", field: "serialNumber" });
    }
    const { contentType } = await checkFile(
      "verification_video", { bytes: input.video, declaredType: input.contentType, filename: input.filename }, VISUAL_KYC_VIDEO_MAX_BYTES,
    ).catch((err) => {
      if (!(err instanceof FileRefused)) throw err;
      if (err.code === "DOCUMENT_TOO_LARGE") throw new BadRequestException({ code: "VIDEO_TOO_LARGE", message: "The video must be at most 5 MB" });
      if (err.code === "VIDEO_CODEC_NOT_ALLOWED" || err.code === "VIDEO_LENGTH_NOT_ALLOWED") throw new BadRequestException({ code: err.code, message: err.message });
      throw new BadRequestException({ code: "VIDEO_INVALID", message: "A recorded video in MP4 or WebM is required" });
    });

    const mobile = await this.primaryMobile(userAccountId);
    if (!mobile || mobile.ownership_match_status !== "matched" || !mobile.access_verified_at) {
      throw new BadRequestException({
        code: "PREREQUISITES_INCOMPLETE",
        message: "Visual KYC requires a matched ownership check and verified mobile possession",
      });
    }
    if (!nationalCode) {
      throw new BadRequestException({ code: "NATIONAL_ID_REQUIRED", message: "A national ID is required" });
    }

    return withProviderCall(userAccountId, "identity_video", async (asks) => {
      // An earlier video may just have been processed.
      await this.assertPersonalCaseActionable(userAccountId, kind);
      // The route asked before it read the video. The text may have been replaced since, and nothing leaves without consent.
      await requireIdentityConsent(userAccountId, "identity_video");
      if (!(await identityFinnotechServiceReady("visualKyc"))) throw providerUnavailable();
      await asks();
      // The scores prove no birth date, so the registry is asked too, at the same time and once for each person (D-344).
      const inquiry = inquireWithVideo({ userAccountId, caseKind: kind, nationalCode, birthDate: input.birthDate });
      let outcome;
      try {
        outcome = await compareLiveVideoWithNationalCard({
          video: input.video,
          contentType,
          nationalCode,
          birthDate: input.birthDate,
          serialNumber,
        });
      } catch (err) {
        if (err instanceof FinnotechServiceUnavailable) throw providerUnavailable();
        throw err;
      } finally {
        await inquiry;
      }

      return await withTransaction(async (client) => {
        const caseId = await this.actionablePersonalCase(client, userAccountId, kind);
        // The video proves one person; the number must still be the one confirmed for the same national code.
        const still = await this.primaryMobile(userAccountId, client);
        if (still?.mobile_contact_id !== mobile.mobile_contact_id || !still.access_verified_at
          || (await this.subject(userAccountId, client)).nationalCode !== nationalCode) throw subjectChanged();
        if (outcome.outcome === "refused") {
          // The provider answered and compared nothing. That is no evidence about the person, and no outage either.
          await this.recordCheck(client, {
            caseId,
            purpose: "visual_kyc",
            operation: "compare_live_video_with_national_card",
            result: "indeterminate",
            payloadRef: outcome.trackId,
          });
          return { kind: "refused" as const };
        }
        if (outcome.outcome === "temporarily_unavailable") {
          await this.recordCheck(client, {
            caseId,
            purpose: "visual_kyc",
            operation: "compare_live_video_with_national_card",
            result: "technical_failure",
            payloadRef: outcome.trackId,
          });
          const closed = inClosedHours(this.now());
          if (!closed) await serviceDisrupted(queryOn(client), userAccountId);
          return { kind: "unavailable" as const, closed };
        }
        // provider_payload_ref keeps the provider track reference; scores go to the typed
        // visual_kyc_result row (D-144 amendment). No threshold is applied (D-119).
        const checkId = await this.recordCheck(client, {
          caseId,
          purpose: "visual_kyc",
          operation: "compare_live_video_with_national_card",
          result: "pending",
          payloadRef: outcome.trackId,
        });
        const e = outcome.evidence;
        await client.query(
          `INSERT INTO visual_kyc_result (
             verification_check_id, face_verification, liveness, speech_similarity,
             print_liveness, replay_liveness, registry_tracking_code, recorded_at
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())`,
          [checkId, e.faceVerification, e.liveness, e.speechSimilarity, e.printLiveness, e.replayLiveness, e.trackingCode],
        );
        const next = kind === "ceo_kyc" ? await this.representativeEvidenceStored(client, userAccountId, caseId) : "under_review";
        await client.query(`UPDATE verification_case SET status = $2, updated_at = NOW() WHERE verification_case_id = $1`, [caseId, next]);
        if (next === "under_review") await submissionReceived(queryOn(client), userAccountId, [kind]);
        return { kind: "stored" as const, caseStatus: next };
      }).then((result) => {
        if (result.kind === "refused") {
          throw new HttpException(
            {
              code: "VISUAL_KYC_NOT_COMPARED",
              message: "The provider could not compare this video with these details. Check the birth date and the card serial. This is not a rejection.",
            },
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
        }
        if (result.kind === "unavailable" && result.closed) {
          throw new HttpException(
            {
              code: "VISUAL_KYC_CLOSED_HOURS",
              message: "The provider does not offer this service between about 23:00 and 07:00. Try again after that. This is not a rejection.",
            },
            HttpStatus.SERVICE_UNAVAILABLE,
          );
        }
        if (result.kind === "unavailable") {
          throw new HttpException(
            {
              code: "VISUAL_KYC_TEMPORARILY_UNAVAILABLE",
              message: "Visual KYC is temporarily unavailable. Try again later. This is not a rejection.",
            },
            HttpStatus.SERVICE_UNAVAILABLE,
          );
        }
        return { caseStatus: result.caseStatus };
      });
    });
  }

  /** The CEO case goes to review when both halves are there: this evidence and the finished board listing. */
  private async representativeEvidenceStored(client: PoolClient, userAccountId: string, caseId: string): Promise<"under_review" | "in_progress" | "approved"> {
    await client.query(`UPDATE organization_operator SET ceo_identity_evidence_at = NOW() WHERE user_account_id = $1`, [userAccountId]);
    const kase = await client.query<{ status: string }>(`SELECT status FROM verification_case WHERE verification_case_id = $1`, [caseId]);
    if (kase.rows[0]?.status === "approved") return "approved";
    const { rows } = await client.query<{ result: string }>(
      `SELECT result FROM verification_check WHERE verification_case_id = $1 AND check_purpose = 'ceo_board_listing'
       ORDER BY recorded_at DESC LIMIT 1`,
      [caseId],
    );
    return boardListingFinished(rows[0]?.result) ? "under_review" : "in_progress";
  }

  /** The board listing of this open CEO case is there and only the person's own steps are missing: nothing to ask the provider. */
  private async waitsOnlyForPerson(userAccountId: string, ceo: CaseRow | null): Promise<boolean> {
    if (ceo?.status !== "in_progress") return false;
    const { rows } = await query<{ proven: boolean; listing: string | null }>(
      `SELECT ceo_identity_evidence_at IS NOT NULL AS proven,
              (SELECT result FROM verification_check WHERE verification_case_id = $2 AND check_purpose = 'ceo_board_listing'
               ORDER BY recorded_at DESC LIMIT 1) AS listing
       FROM organization_operator WHERE user_account_id = $1`,
      [userAccountId, ceo.verification_case_id],
    );
    return !rows[0]?.proven && boardListingFinished(rows[0]?.listing);
  }

  /** The checks of the CEO case were made for other identifiers. They stay as a record; a new entry says that each is due again. */
  private async ceoChecksDueAgain(client: PoolClient, userAccountId: string): Promise<void> {
    const ceo = await this.latestCase(client, userAccountId, "ceo_kyc");
    if (!ceo) return;
    const { rows } = await client.query<{ purpose: string }>(
      `SELECT DISTINCT check_purpose AS purpose FROM verification_check
       WHERE verification_case_id = $1 AND check_purpose IN ('ceo_board_listing', 'ceo_member_match')`,
      [ceo.verification_case_id],
    );
    for (const { purpose } of rows) {
      await this.recordCheck(client, { caseId: ceo.verification_case_id, purpose, operation: null, result: "pending", payloadRef: null });
    }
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
   * Corporate verification (D-140 §4, D-144 amendment). The operator enters the company national
   * ID and the registered CEO's national code. Four provider lookups run as separate checks:
   * company information on `company_kyb`; board listing and member match on `ceo_kyc`;
   * authorized signatories on `authority`. Each case is reviewed and decided on its own.
   * A provider failure leaves the affected case open for a retry (D-120); nothing is approved.
   * Each case needs only its own service: one that is not available holds back its case and no other.
   * The CEO case also waits for the personal steps of the person it names (D-282, TD-041).
   */
  async submitCompanyVerification(
    userAccountId: string,
    input: { companyNationalId: string; ceoNationalCode: string },
  ) {
    await this.requireCategory(userAccountId, "legal_entity_operator");
    const companyNationalId = String(input.companyNationalId ?? "").trim();
    const ceoNationalCode = String(input.ceoNationalCode ?? "").trim();
    if (!/^\d{11}$/.test(companyNationalId)) {
      throw new BadRequestException({ code: "VALIDATION", message: "Company national ID must be 11 digits", field: "companyNationalId" });
    }
    if (!/^\d{10}$/.test(ceoNationalCode)) {
      throw new BadRequestException({ code: "VALIDATION", message: "CEO national code must be 10 digits", field: "ceoNationalCode" });
    }
    await this.refuseForeignCompany(userAccountId);
    await requireIdentityConsent(userAccountId, "company_documents");
    return withProviderCall(userAccountId, "company_form", (asks) => this.checkCompany(userAccountId, companyNationalId, ceoNationalCode, asks));
  }

  private async checkCompany(userAccountId: string, companyNationalId: string, ceoNationalCode: string, asks: () => Promise<void>) {
    const org = await query<{ organization_id: string; company_national_id: string | null; ceo_national_code: string | null }>(
      `SELECT o.organization_id, o.company_national_id, op.ceo_national_code
       FROM organization_operator op JOIN organization o USING (organization_id)
       WHERE op.user_account_id = $1`,
      [userAccountId],
    );
    const organizationId = org.rows[0]?.organization_id;
    if (!organizationId) {
      throw new BadRequestException({ code: "ORGANIZATION_REQUIRED", message: "No organization is recorded for this account" });
    }

    const serviceOf = { company_kyb: "companyInfo", ceo_kyc: "boardMembers", authority: "authorizedSignatories" } as const;
    const ready = new Set<string>();
    await Promise.all(Object.entries(serviceOf).map(async ([kind, key]) => {
      if (await identityFinnotechServiceReady(key)) ready.add(kind);
    }));
    if (ready.size === 0) throw providerUnavailable();
    // Membership matching runs only once its legalId semantics are confirmed and the owner enabled it.
    const memberReady = await identityFinnotechServiceReady("membershipMatch");

    const kinds = ["company_kyb", "ceo_kyc", "authority"] as const;
    const before = await Promise.all(kinds.map((kind) => this.latestCase(null, userAccountId, kind)));
    const actionable = new Set(
      kinds.filter((_, i) => !before[i] || APPLICANT_ACTIONABLE.has(before[i]!.status)),
    );
    // An open CEO case does not move while a case of the company is rejected.
    const ceoClosed = before.some((c) => c?.status === "rejected") && actionable.delete("ceo_kyc");
    if (actionable.size === 0) throw caseClosedError(ceoClosed ? "rejected" : before[0]?.status ?? "under_review");
    // Identifiers may change only while every corporate case is still open to the applicant.
    const stored = org.rows[0];
    const changing =
      (stored.company_national_id && stored.company_national_id !== companyNationalId) ||
      (stored.ceo_national_code && stored.ceo_national_code !== ceoNationalCode);
    if (changing && actionable.size !== kinds.length) {
      throw identifiersLocked();
    }
    if (!changing && actionable.has("ceo_kyc") && (await this.waitsOnlyForPerson(userAccountId, before[1]))) {
      actionable.delete("ceo_kyc");
      if (actionable.size === 0) {
        return {
          companyKybStatus: before[0]!.status, ceoStatus: before[1]!.status, authorityStatus: before[2]!.status,
          temporarilyUnavailable: false, servicesNotAvailable: [],
        };
      }
    }

    // Nothing is stored when no open case can be checked now.
    const canCheck = (kind: string) => actionable.has(kind as (typeof kinds)[number]) && ready.has(kind);
    if (!kinds.some(canCheck)) throw providerUnavailable();
    /** Asks for one case. A service that turns out to be switched off or without a grant holds back only that case. */
    const ask = async <T>(kind: string, lookup: () => Promise<T>): Promise<T | null> => {
      if (!canCheck(kind)) return null;
      try {
        return await lookup();
      } catch (err) {
        if (!(err instanceof FinnotechServiceUnavailable)) throw err;
        ready.delete(kind);
        return null;
      }
    };

    await asks();
    let company: Awaited<ReturnType<typeof companyInfo>> | null = null;
    let board: Awaited<ReturnType<typeof boardMembers>> | null = null;
    let member: Awaited<ReturnType<typeof matchLegalIdWithMembers>> | null = null;
    let signatories: Awaited<ReturnType<typeof authorizedSignatories>> | null = null;
    company = await ask("company_kyb", () => companyInfo(companyNationalId));
    board = await ask("ceo_kyc", () => boardMembers(companyNationalId));
    // legalId = company national ID is pending provider confirmation (D-140 amendment). Without its answer the case goes on.
    if (memberReady && board) {
      member = await matchLegalIdWithMembers({ nationalCode: ceoNationalCode, legalId: companyNationalId }).catch((err) => {
        if (err instanceof FinnotechServiceUnavailable) return null;
        throw err;
      });
    }
    signatories = await ask("authority", () => authorizedSignatories(companyNationalId));
    if (!company && !board && !signatories) throw providerUnavailable();

    const result = await withTransaction(async (client) => {
      for (const kind of kinds) await this.lockApplicantCase(client, userAccountId, kind);
      // Another submission may have finished during the provider calls. An identifier that a
      // submitted case was checked against must not be replaced (D-172).
      const locked = await client.query<{ company_national_id: string | null; ceo_national_code: string | null; proven: boolean }>(
        `SELECT o.company_national_id, op.ceo_national_code, op.ceo_identity_evidence_at IS NOT NULL AS proven
         FROM organization_operator op JOIN organization o USING (organization_id)
         WHERE op.user_account_id = $1 FOR UPDATE`,
        [userAccountId],
      );
      const current = locked.rows[0];
      const replaces =
        (current?.company_national_id && current.company_national_id !== companyNationalId) ||
        (current?.ceo_national_code && current.ceo_national_code !== ceoNationalCode);
      if (replaces) {
        for (const kind of kinds) {
          const latest = await this.latestCase(client, userAccountId, kind);
          if (latest && !APPLICANT_ACTIONABLE.has(latest.status)) throw identifiersLocked();
        }
        await this.ceoChecksDueAgain(client, userAccountId);
      }
      await client.query(`UPDATE organization SET company_national_id = $2, updated_at = NOW() WHERE organization_id = $1`, [
        organizationId,
        companyNationalId,
      ]);
      const samePerson = current?.ceo_national_code === ceoNationalCode;
      await client.query(
        `UPDATE organization_operator SET ceo_national_code = $2,
           ceo_identity_evidence_at = CASE WHEN $3 THEN ceo_identity_evidence_at END WHERE user_account_id = $1`,
        [userAccountId, ceoNationalCode, samePerson],
      );
      // A number matched to one person says nothing about another, and is not kept without a match.
      if (!samePerson) await client.query(`DELETE FROM mobile_contact WHERE user_account_id = $1`, [userAccountId]);
      // Read again: a reviewer may have decided during the provider calls.
      const refused = await client.query<{ rejected: boolean }>(`SELECT ${COMPANY_CASE_REJECTED} AS rejected`, [userAccountId]);
      if (refused.rows[0].rejected) actionable.delete("ceo_kyc");
      const statuses: Record<string, string> = {};
      const submitted: string[] = [];
      let unavailable = false;
      const notAvailable: string[] = [];
      for (const kind of kinds) {
        const latest = await this.latestCase(client, userAccountId, kind);
        if (latest && !APPLICANT_ACTIONABLE.has(latest.status)) {
          statuses[kind] = latest.status;
          continue;
        }
        if (!actionable.has(kind)) {
          statuses[kind] = latest?.status ?? "not_started";
          continue;
        }
        const caseId = latest?.verification_case_id ?? (await this.openCorporateCase(client, userAccountId, organizationId, kind));
        if (!ready.has(kind)) {
          // Not asked, so there is nothing to record. The case stays open, and a reviewer's request for correction stays visible.
          statuses[kind] = latest?.status ?? "in_progress";
          notAvailable.push(serviceOf[kind]);
          continue;
        }
        const outcomes: { purpose: string; outcome: LookupOutcome<unknown>; store: (checkId: string) => Promise<void> }[] = [];
        if (kind === "company_kyb" && company) {
          const c = company;
          outcomes.push({
            purpose: "company_registration",
            outcome: c,
            store: async (checkId) => {
              if (c.outcome !== "found") return;
              await this.storeKybFacts(client, checkId, "company_info", {
                companyTitle: c.facts.title,
                registrationNo: c.facts.registrationNo,
                registrationStatus: c.facts.status,
                registrationDate: c.facts.persianRegistrationDate ?? c.facts.registrationDate,
              });
            },
          });
        }
        if (kind === "ceo_kyc" && board) {
          const b = board;
          const m = member;
          outcomes.push({
            purpose: "ceo_board_listing",
            outcome: b,
            store: async (checkId) => {
              if (b.outcome !== "found") return;
              const rows = b.facts.boardMembers.filter((x) => x.nationalId === ceoNationalCode);
              await this.storeKybFacts(client, checkId, "board_members", {
                subjectListed: rows.length > 0,
                subjectRoles: rows.map((x) => x.roleName).filter((x): x is string => Boolean(x)),
              });
            },
          });
          if (m) outcomes.push({
            purpose: "ceo_member_match",
            outcome: m,
            store: async (checkId) => {
              if (m.outcome !== "found") return;
              await this.storeKybFacts(client, checkId, "membership_match", {
                subjectListed: m.facts.isMatched,
                subjectRoles: m.facts.positions.map((x) => x.positionName).filter((x): x is string => Boolean(x)),
                newspaperDate: m.facts.positions[0]?.newspaperDate ?? null,
              });
            },
          });
        }
        if (kind === "authority" && signatories) {
          const a = signatories;
          outcomes.push({
            purpose: "authorized_signatory_listing",
            outcome: a,
            store: async (checkId) => {
              if (a.outcome !== "found") return;
              const rows = a.facts.holders.filter((x) => x.nationalId === ceoNationalCode);
              await this.storeKybFacts(client, checkId, "authorized_signatories", {
                companyTitle: a.facts.companyTitle,
                subjectListed: rows.length > 0,
                subjectRoles: rows.map((x) => x.title).filter((x): x is string => Boolean(x)),
                signatureCategories: [...new Set(rows.map((x) => x.category))],
                newspaperDate: a.facts.lastNewspaperDate ?? a.facts.newspaperDate,
              });
            },
          });
        }
        let caseUnavailable = false;
        for (const item of outcomes) {
          const checkId = await this.recordCheck(client, {
            caseId,
            purpose: item.purpose,
            operation: OPERATION_NAMES[item.purpose],
            result: lookupResult(item.purpose, item.outcome, ceoNationalCode),
            payloadRef: item.outcome.trackId,
          });
          await item.store(checkId);
          if (item.outcome.outcome === "technical_failure") caseUnavailable = true;
        }
        const waitsForPerson = kind === "ceo_kyc" && !(samePerson && current?.proven);
        const next = caseUnavailable || waitsForPerson ? "in_progress" : "under_review";
        await client.query(
          `UPDATE verification_case SET status = $2, provider = 'finnotech', updated_at = NOW() WHERE verification_case_id = $1`,
          [caseId, next],
        );
        statuses[kind] = next;
        if (next === "under_review") submitted.push(kind);
        unavailable = unavailable || caseUnavailable;
      }
      await submissionReceived(queryOn(client), userAccountId, submitted);
      if (unavailable) await serviceDisrupted(queryOn(client), userAccountId);
      return { statuses, unavailable, notAvailable };
    });
    return {
      companyKybStatus: result.statuses.company_kyb,
      ceoStatus: result.statuses.ceo_kyc,
      authorityStatus: result.statuses.authority,
      temporarilyUnavailable: result.unavailable,
      servicesNotAvailable: result.notAvailable,
    };
  }

  /** A company registered outside Iran has its own path without Iranian identifiers (foreign-company.service.ts). */
  private async refuseForeignCompany(userAccountId: string): Promise<void> {
    if (await foreignCompanyStatus(userAccountId)) throw new ConflictException({ code: "COMPANY_PATH_MISMATCH", message: "This step is for a company registered in Iran" });
  }

  /** Opens a corporate case. The authority case is bound to a pending representative_authority row. */
  private async openCorporateCase(
    client: PoolClient,
    userAccountId: string,
    organizationId: string,
    kind: "company_kyb" | "ceo_kyc" | "authority",
  ): Promise<string> {
    let partyId = organizationId;
    if (kind === "authority") {
      partyId = randomUUID();
      // Pending until the last of the three approvals activates it (D-290).
      await client.query(
        `INSERT INTO representative_authority (
           representative_authority_id, organization_id, user_account_id, status,
           is_active_v1, signing_authority_status, created_at, updated_at
         ) VALUES ($1,$2,$3,'pending',FALSE,'pending',NOW(),NOW())`,
        [partyId, organizationId, userAccountId],
      );
    }
    return this.createCase(client, {
      userAccountId,
      kind,
      partyType: kind === "authority" ? "representative_authority" : "legal_entity",
      partyId,
      provider: "finnotech",
      status: "in_progress",
    });
  }

  private async storeKybFacts(
    client: PoolClient,
    checkId: string,
    operation: "company_info" | "board_members" | "authorized_signatories" | "membership_match",
    facts: {
      companyTitle?: string | null;
      registrationNo?: string | null;
      registrationStatus?: string | null;
      registrationDate?: string | null;
      subjectListed?: boolean;
      subjectRoles?: string[];
      signatureCategories?: string[];
      newspaperDate?: string | null;
    },
  ): Promise<void> {
    await client.query(
      `INSERT INTO kyb_check_result (
         verification_check_id, operation, company_title, registration_no, registration_status,
         registration_date, subject_listed, subject_roles, signature_categories, newspaper_date, recorded_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW())`,
      [
        checkId,
        operation,
        facts.companyTitle ?? null,
        facts.registrationNo ?? null,
        facts.registrationStatus ?? null,
        facts.registrationDate ?? null,
        facts.subjectListed ?? null,
        facts.subjectRoles ?? null,
        facts.signatureCategories ?? null,
        facts.newspaperDate ?? null,
      ],
    );
  }

  /**
   * Non-Iranian individual: record the passport (country + number uniqueness,
   * kyc-eligibility.md §5) and open separate identity and mobile support reviews.
   */
  async submitPassport(userAccountId: string, input: PassportInput) {
    await this.requireCategory(userAccountId, "non_iranian_individual");
    await requireIdentityConsent(userAccountId, "passport");
    const passport = readPassport(input);
    const { countryOfIssuance: country, passportNumber: number } = passport;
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
             passport_document_id, user_account_id, country_of_issuance, passport_number,
             legal_name, nationality_country_codes, birth_date, expires_on, is_current, created_at
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,TRUE,NOW())`,
          [randomUUID(), userAccountId, country, number, passport.legalName, passport.nationalities, passport.birthDate, passport.expiresOn],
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
        await submissionReceived(queryOn(client), userAccountId, ["non_iranian_identity"]);
        return { identityStatus, mobileStatus };
      });
    } catch (err) {
      if ((err as { code?: string })?.code === "23505") {
        throw new ConflictException({ code: "DUPLICATE_PASSPORT", message: "This passport cannot be used for this account" });
      }
      throw err;
    }
  }

  /**
   * The image of the current passport (D-209 item 3). It follows the passport data, whose case is then under
   * review. One image per passport: a second one is taken only when the scan refused the first, so a reviewer
   * decides on the file that was there. Files of earlier passports are kept (D-221 item 5).
   */
  async submitPassportImage(userAccountId: string, file: IdentityFile) {
    await this.requireCategory(userAccountId, "non_iranian_individual");
    await requireIdentityConsent(userAccountId, "passport");
    const accepted = await acceptedFile(file);
    const receiving = await withTransaction(async (client) => {
      const target = await this.passportWithoutImage(client, userAccountId, null);
      return { ...target, ...(await beginFile(client, file, accepted.contentType, { ...target, documentCode: "passport_image" })) };
    });
    try {
      await storeFile(file, accepted, receiving);
      await withTransaction(async (client) => {
        // The case may have been decided while the store was writing.
        const { passportId } = await this.passportWithoutImage(client, userAccountId, receiving.documentId);
        // Corrected meanwhile: the image belongs to the earlier passport.
        if (passportId !== receiving.passportId) throw passportRequired();
        if (!(await fileStored(client, receiving))) throw caseClosedError("under_review");
      });
    } catch (err) {
      // If this fails too, the record stays 'receiving' and is given up by the next attempt.
      await fileLost(receiving).catch(() => undefined);
      throw err;
    }
    return { scanStatus: "pending" as const };
  }

  /** The current passport of a case under review, if no other file is its image. Holds the case until the end of the transaction. */
  private async passportWithoutImage(client: PoolClient, userAccountId: string, own: string | null): Promise<{ caseId: string; passportId: string }> {
    await this.lockApplicantCase(client, userAccountId, "non_iranian_identity");
    const latest = await this.latestCase(client, userAccountId, "non_iranian_identity");
    if (!latest) throw passportRequired();
    // A reviewer does not take the lock of the applicant; the row is what both change.
    const held = await client.query<{ status: string }>(
      `SELECT status FROM verification_case WHERE verification_case_id = $1 FOR UPDATE`, [latest.verification_case_id]);
    const status = held.rows[0].status;
    if (APPLICANT_ACTIONABLE.has(status)) throw passportRequired();
    if (status !== "under_review") throw caseClosedError(status);
    const { rows } = await client.query<{ id: string }>(
      `SELECT passport_document_id AS id FROM passport_document WHERE user_account_id = $1 AND is_current`, [userAccountId]);
    if (!rows[0]) throw passportRequired();
    await giveUpStaleFiles(client, rows[0].id);
    const image = await client.query(
      `SELECT 1 FROM verification_document
        WHERE passport_document_id = $1 AND scan_status NOT IN ('infected', 'lost') AND verification_document_id IS DISTINCT FROM $2::uuid`,
      [rows[0].id, own],
    );
    if (image.rowCount) throw caseClosedError(status);
    return { caseId: latest.verification_case_id, passportId: rows[0].id };
  }
}
