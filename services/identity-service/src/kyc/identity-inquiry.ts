import { randomUUID } from "crypto";
import { ConflictException, HttpException, ServiceUnavailableException } from "@nestjs/common";
import { logError } from "@hamsu/shared";
import { query, queryOn, withTransaction } from "../db";
import { toLatinDigits } from "../validation/iran";
import { identityFinnotechServiceReady } from "../finnotech-runtime";
import { FinnotechServiceUnavailable, identificationInquiry, type IdentificationInquiryFacts, type LookupOutcome } from "./finnotech-kyc.client";
import { withProviderCall } from "./provider-call";

type On = typeof query;
export type InquiryResult = "matched" | "mismatched" | "indeterminate" | "technical_failure" | "pending";
type LifeStatus = "alive" | "deceased" | "unrecognized";
export type InquirySubject = {
  userAccountId: string; caseKind: "iranian_individual_kyc" | "ceo_kyc"; nationalCode: string;
  /** yyyy/mm/dd, as the person gave it with the video. */
  birthDate: string;
};
type Asked = InquirySubject & { id: string; result: InquiryResult };

/** SQL: the national code that the account ($1) names now, the person's own or the CEO's. */
const CURRENT_CODE = `(SELECT CASE WHEN u.account_category = 'legal_entity_operator' THEN o.ceo_national_code ELSE n.national_id_number END
  FROM user_account u LEFT JOIN iranian_national_identity n USING (user_account_id) LEFT JOIN organization_operator o USING (user_account_id)
  WHERE u.user_account_id = $1)`;
const INQUIRIES = `verification_check k JOIN identity_inquiry_result r USING (verification_check_id) JOIN verification_case c USING (verification_case_id)`;

/** SQL condition: the newest inquiry of this account ($1) is about its present national code and matched. */
export const IDENTITY_CONFIRMED = `EXISTS (SELECT 1 FROM (
  SELECT k.result, r.national_code FROM ${INQUIRIES} WHERE c.user_account_id = $1 ORDER BY k.recorded_at DESC LIMIT 1) newest
  WHERE newest.result = 'matched' AND newest.national_code = ${CURRENT_CODE})`;

/**
 * What an answer proves (D-344). Matched: the registry knows this national code with this birth date and the person is
 * alive. The provider documents neither its answer to a wrong pair nor every text, so whatever is not said plainly stays
 * unclear and is never taken as a match. Names are not compared here: spellings differ, and a reviewer sees both.
 */
export function judgeInquiry(outcome: LookupOutcome<IdentificationInquiryFacts>, birthDate: string): { result: InquiryResult; lifeStatus: LifeStatus | null } {
  if (outcome.outcome === "technical_failure") return { result: "technical_failure", lifeStatus: null };
  if (outcome.outcome !== "found") return { result: "indeterminate", lifeStatus: null };
  const { deathStatus, birthDate: registered } = outcome.facts;
  const lifeStatus = deathStatus === null ? null : deathStatus.trim() === "زنده" ? "alive" : deathStatus.trim() === "مرده" ? "deceased" : "unrecognized";
  const digits = (text: string | null) => toLatinDigits(text ?? "").replace(/\D/g, "");
  if (lifeStatus === "deceased") return { result: "mismatched", lifeStatus };
  if (digits(registered).length !== 8) return { result: "indeterminate", lifeStatus };
  if (digits(registered) !== digits(birthDate)) return { result: "mismatched", lifeStatus };
  return { result: lifeStatus === "alive" ? "matched" : "indeterminate", lifeStatus };
}

async function store(
  s: InquirySubject, result: InquiryResult, trackId: string | null,
  registry: { firstName: string | null; lastName: string | null; lifeStatus: LifeStatus | null } | null,
): Promise<void> {
  await withTransaction(async (client) => {
    const id = randomUUID();
    const on = queryOn(client);
    const check = await on(
      `INSERT INTO verification_check (verification_check_id, verification_case_id, check_purpose, provider_operation, result, provider_payload_ref, recorded_at)
       SELECT $1::uuid, verification_case_id, 'national_identity', $4::text, $5::text, $6::text, clock_timestamp() FROM verification_case
       WHERE user_account_id = $2 AND case_kind = $3 AND status <> 'closed' ORDER BY created_at DESC LIMIT 1`,
      [id, s.userAccountId, s.caseKind, trackId ? "identification_inquiry" : null, result, trackId]);
    if (!check.rowCount) return;
    await on(
      `INSERT INTO identity_inquiry_result (verification_check_id, national_code, birth_date, registry_first_name, registry_last_name, life_status)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [id, s.nationalCode, s.birthDate, registry?.firstName ?? null, registry?.lastName ?? null, registry?.lifeStatus ?? null]);
  });
}

const ROW = `SELECT k.verification_check_id AS id, k.result, c.user_account_id AS "userAccountId", c.case_kind AS "caseKind",
  r.national_code AS "nationalCode", r.birth_date AS "birthDate" FROM ${INQUIRIES} WHERE c.user_account_id = $1`;

/** The newest inquiry of the account, if it is about its present national code. */
export async function newestInquiry(on: On, userAccountId: string): Promise<Asked | null> {
  const { rows } = await on<Asked & { current: boolean }>(
    `SELECT newest.*, newest."nationalCode" = ${CURRENT_CODE} AS current FROM (${ROW} ORDER BY k.recorded_at DESC LIMIT 1) newest`, [userAccountId]);
  return rows[0]?.current ? rows[0] : null;
}

/**
 * Asks once for a person: a clear answer for the same national code and birth date is used again and not paid for twice.
 * `recorded`: a reviewer wants it asked anew; it runs only when the question is really sent, right before that.
 * Nothing is decided here, and nobody is rejected by it.
 */
export function inquireIdentity(s: InquirySubject, recorded?: () => Promise<void>): Promise<InquiryResult> {
  return withProviderCall(s.userAccountId, "identity_inquiry", async (asks) => {
    if (!recorded) {
      const { rows: [known] } = await query<Asked>(
        `${ROW} AND r.national_code = $2 AND r.birth_date = $3 AND k.result IN ('matched', 'mismatched') ORDER BY k.recorded_at DESC LIMIT 1`,
        [s.userAccountId, s.nationalCode, s.birthDate]);
      if (known) {
        // Something else was asked since: this answer has to be the newest again.
        if ((await newestInquiry(query, s.userAccountId))?.id !== known.id) await repeatRecord(s, known.id);
        return known.result;
      }
    }
    if (!(await identityFinnotechServiceReady("identificationInquiry"))) throw notEnabled();
    await asks();
    await recorded?.();
    let outcome;
    try {
      outcome = await identificationInquiry({ nationalCode: s.nationalCode, birthDate: s.birthDate });
    } catch (err) {
      if (!(err instanceof FinnotechServiceUnavailable)) throw err;
      throw notEnabled();
    }
    const { result, lifeStatus } = judgeInquiry(outcome, s.birthDate);
    await store(s, result, outcome.trackId, outcome.outcome === "found" ? { firstName: outcome.facts.firstName, lastName: outcome.facts.lastName, lifeStatus } : null);
    return result;
  });
}

const notEnabled = () => new ServiceUnavailableException({
  code: "PROVIDER_NOT_ENABLED", message: "This verification service is not available yet. Nothing was changed.",
});

async function repeatRecord(s: InquirySubject, id: string): Promise<void> {
  const { rows: [k] } = await query<{ result: InquiryResult; ref: string; first: string | null; last: string | null; life: LifeStatus | null }>(
    `SELECT k.result, k.provider_payload_ref AS ref, r.registry_first_name AS first, r.registry_last_name AS last, r.life_status AS life
     FROM verification_check k JOIN identity_inquiry_result r USING (verification_check_id) WHERE k.verification_check_id = $1`, [id]);
  await store(s, k.result, k.ref, { firstName: k.first, lastName: k.last, lifeStatus: k.life });
}

/**
 * The inquiry that goes along with a video. It never disturbs the video: when nothing could be asked, the check is
 * recorded as due with what is needed to ask later, and the case cannot be approved until then.
 */
export async function inquireWithVideo(s: InquirySubject): Promise<void> {
  try {
    await inquireIdentity(s);
  } catch (err) {
    const code = err instanceof HttpException ? (err.getResponse() as { code?: string }).code : "unexpected";
    if (code === "SUBMISSION_IN_PROGRESS") return;
    if (code === "unexpected") logError("identity-service", "identity_inquiry_failed", { errorName: err instanceof Error ? err.name : "unknown" });
    await store(s, "pending", null, null).catch(() => logError("identity-service", "identity_inquiry_not_recorded"));
  }
}

export const inquiryNotPossible = () => new ConflictException({
  code: "IDENTITY_INQUIRY_NOT_POSSIBLE",
  message: "The inquiry has matched already, or no birth date is known for the present national code. In that case return the case to the applicant: a new video brings the birth date and the inquiry with it.",
});
