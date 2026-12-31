import { randomBytes, randomUUID } from "crypto";
import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import type { PoolClient } from "pg";
import { query, queryOn, withTransaction } from "../db";
import { OtpChallengeService } from "../otp/otp-challenge.service";
import { feeDebtReason } from "../participation/fee-debt";
import { passportState, recordRestriction, restrictionReasons } from "../participation/party-restriction";
import { maskE164, normalizeIranianMobile } from "../validation/iran";

/** The two categories of a person. An account of a company is another legal person and is never changed here (D-348 item 4). */
export const PERSON_CATEGORIES = ["iranian_individual", "non_iranian_individual"] as const;
export type PersonCategory = (typeof PERSON_CATEGORIES)[number];
export const CATEGORY_CORRECTION_PURPOSE = "category_correction";
const LIST = 100;

/** The cases that a person's account can have. Their locks are taken in this order, as the passport step takes them. */
const PERSON_CASES = ["iranian_individual_kyc", "non_iranian_identity", "non_iranian_mobile"] as const;

/** One change at a time for the cases of an applicant. It lasts until the transaction ends. */
export const lockApplicant = (client: PoolClient, userAccountId: string, caseKind: string) =>
  client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`kyc:${userAccountId}:${caseKind}`]);

export type CategoryDetails = { firstName?: string; lastName?: string; nationalId?: string; mobile?: string; nationality?: string };
type Input = CategoryDetails & { targetCategory: PersonCategory };
type On = typeof query;

const invalid = (field: string) => new BadRequestException({ code: "VALIDATION", message: `${field} is missing or not valid`, field });
const conflict = (code: string, message: string) => new ConflictException({ code, message });
const duplicate = (field: "nationalId" | "mobile") => new ConflictException({
  code: "DUPLICATE_IDENTIFIER", message: "An account with this identifier already exists. Use recovery or support.", field,
});

type Account = {
  category: string; active: boolean; started: boolean; email: string;
  first_name: string | null; last_name: string | null; nationality: string | null; trading_party_id: string | null;
};

/**
 * `started`: a document, an inquiry, a case or anything that rests on a verification exists, so the person alone may not
 * change the category any more. An inquiry that is running now counts, and so does everything of a trading party.
 */
async function accountState(on: On, userAccountId: string): Promise<Account> {
  const { rows: [row] } = await on<Account>(
    `SELECT u.account_category AS category, u.email, u.first_name, u.last_name, u.nationality_country_code AS nationality, u.trading_party_id,
       u.status = 'active' AND u.registration_lifecycle IN ('active', 'active_restricted') AS active,
       (u.trading_party_id IS NOT NULL
        OR EXISTS (SELECT 1 FROM verification_case c WHERE c.user_account_id = u.user_account_id)
        OR EXISTS (SELECT 1 FROM passport_document p WHERE p.user_account_id = u.user_account_id)
        OR EXISTS (SELECT 1 FROM provider_call_attempt a WHERE a.user_account_id = u.user_account_id AND (a.asked_at IS NOT NULL OR a.finished_at IS NULL))
        OR EXISTS (SELECT 1 FROM mobile_contact m WHERE m.user_account_id = u.user_account_id
             AND (m.ownership_match_status <> 'not_checked' OR m.access_verified_at IS NOT NULL OR m.manually_verified_at IS NOT NULL))
        OR EXISTS (SELECT 1 FROM organization_membership o WHERE o.user_account_id = u.user_account_id)
        OR EXISTS (SELECT 1 FROM organization_operator o WHERE o.user_account_id = u.user_account_id)) AS started
     FROM user_account u WHERE u.user_account_id = $1`, [userAccountId]);
  if (!row) throw new NotFoundException({ code: "ACCOUNT_NOT_FOUND", message: "Account not found" });
  return row;
}

const isPerson = (category: string): category is PersonCategory => (PERSON_CATEGORIES as readonly string[]).includes(category);
function pathOf(account: Account): { path: "self" | "request" | "none"; reason: "COMPANY_ACCOUNT" | "ACCOUNT_NOT_ACTIVE" | "VERIFICATION_STARTED" | null } {
  if (!isPerson(account.category)) return { path: "none", reason: "COMPANY_ACCOUNT" };
  if (!account.active) return { path: "none", reason: "ACCOUNT_NOT_ACTIVE" };
  return account.started ? { path: "request", reason: "VERIFICATION_STARTED" } : { path: "self", reason: null };
}
function requirePath(account: Account, path: "self" | "request"): void {
  const now = pathOf(account).path;
  if (now === path) return;
  if (now === "none") throw conflict("CATEGORY_CORRECTION_NOT_POSSIBLE", "The category of this account cannot be corrected");
  throw now === "request"
    ? conflict("CATEGORY_REVIEW_REQUIRED", "The verification has begun. A request is needed")
    : conflict("CATEGORY_REQUEST_NOT_NEEDED", "The verification has not begun. The category can be corrected directly");
}

/** Only what the new category needs, as the registration asks for it. A name that is not sent stays as the account has it. */
function detailsFor(input: Input, account: Account): CategoryDetails {
  if (input.targetCategory === account.category) throw invalid("targetCategory");
  if (input.targetCategory === "non_iranian_individual") {
    if (!input.nationality || input.nationality === "IR") throw invalid("nationality");
    return { nationality: input.nationality };
  }
  const mobile = normalizeIranianMobile(input.mobile ?? "");
  const firstName = input.firstName?.trim() || account.first_name;
  const lastName = input.lastName?.trim() || account.last_name;
  if (!input.nationalId) throw invalid("nationalId");
  if (!mobile) throw invalid("mobile");
  if (!firstName) throw invalid("firstName");
  if (!lastName) throw invalid("lastName");
  return { nationalId: input.nationalId, mobile, firstName, lastName };
}

const isDuplicate = (err: unknown): err is HttpException =>
  err instanceof HttpException && (err.getResponse() as { code?: string }).code === "DUPLICATE_IDENTIFIER";

/** The unique index on the national code decides between two accounts at the same moment. */
const nationalIdTaken = (err: unknown) =>
  (err as { code?: string; constraint?: string }).constraint === "iranian_national_id_uq" ? duplicate("nationalId") : err;

type Change = { from: string; to: PersonCategory; details: CategoryDetails }
  & ({ challengeId: string } | { requestId: string; operatorId: string; reference: string });

/**
 * Changes the category in the caller's transaction and starts the verification again (D-348). The account, its e-mail
 * address and its trading party stay, and with the party every debt, commitment and restriction. Earlier cases are closed
 * and kept. What the account may do is checked here again, while nothing else can begin a verification step.
 */
async function applyCategory(client: PoolClient, userAccountId: string, change: Change): Promise<void> {
  const on = queryOn(client);
  // Applicant, case, account: the order of the other transactions that hold more than one of them.
  for (const kind of PERSON_CASES) await lockApplicant(client, userAccountId, kind);
  const { rows: cases } = await on<{ id: string; case_kind: string; status: string }>(
    `SELECT verification_case_id AS id, case_kind, status FROM verification_case
     WHERE user_account_id = $1 AND status <> 'closed' ORDER BY verification_case_id FOR UPDATE`, [userAccountId]);
  await on(`SELECT 1 FROM user_account WHERE user_account_id = $1 FOR UPDATE`, [userAccountId]);
  const account = await accountState(on, userAccountId);
  if (account.category !== change.from) throw conflict("CATEGORY_CHANGED", "The category of the account changed meanwhile");
  requirePath(account, "challengeId" in change ? "self" : "request");

  const { details, to } = change;
  if (to === "non_iranian_individual") {
    // D-321: whom the registry confirmed as Iranian stays on the Iranian path, whatever other nationality there is.
    const { rows: [{ iranian }] } = await on<{ iranian: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM verification_case c JOIN verification_check k USING (verification_case_id)
           JOIN identity_inquiry_result r USING (verification_check_id)
           JOIN iranian_national_identity n ON n.user_account_id = c.user_account_id AND n.national_id_number = r.national_code
         WHERE c.user_account_id = $1 AND k.result = 'matched')
         OR EXISTS (SELECT 1 FROM trading_party_identifier
         WHERE trading_party_id = $2 AND identifier_scheme = 'ir_person_national_id') AS iranian`, [userAccountId, account.trading_party_id]);
    if (iranian) throw conflict("IRANIAN_PATH_REQUIRED", "This person was confirmed as an Iranian citizen and stays on the Iranian path");
  } else {
    await assertFree(on, userAccountId, details);
  }
  // An expiry that the regular check has not recorded yet would be out of its sight once a national code identifies the party.
  if (account.trading_party_id && (await passportState(account.trading_party_id, on)) === "expired") {
    await recordRestriction(client, account.trading_party_id, "passport_expired", true);
  }

  const { rows: [before] } = await on<{ national_id_number: string }>(
    `DELETE FROM iranian_national_identity WHERE user_account_id = $1 RETURNING national_id_number`, [userAccountId]);
  await on(
    `INSERT INTO account_category_change (user_account_id, from_category, to_category, category_correction_request_id, challenge_id,
       previous_national_id, previous_nationality, previous_first_name, previous_last_name, closed_case_ids)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::uuid[])`,
    [userAccountId, change.from, to, "requestId" in change ? change.requestId : null, "challengeId" in change ? change.challengeId : null,
      before?.national_id_number ?? null, account.nationality, account.first_name, account.last_name, cases.map((c) => c.id)]);

  await on(
    `UPDATE user_account SET account_category = $2, is_foreign = $3, nationality_country_code = $4,
       first_name = COALESCE($5, first_name), last_name = COALESCE($6, last_name), updated_at = NOW() WHERE user_account_id = $1`,
    [userAccountId, to, to === "non_iranian_individual", details.nationality ?? null, details.firstName ?? null, details.lastName ?? null]);
  // Nothing that was proven on the other path counts on this one.
  await on(`UPDATE passport_document SET is_current = FALSE, superseded_at = NOW() WHERE user_account_id = $1 AND is_current`, [userAccountId]);
  await on(
    `UPDATE mobile_contact SET ownership_match_status = 'not_checked', access_verified_at = NULL, manually_verified_at = NULL,
       usable_for_recovery = FALSE, is_primary = CASE WHEN $2::text IS NULL THEN is_primary ELSE e164_number = $2 END
     WHERE user_account_id = $1`, [userAccountId, details.mobile ?? null]);
  if (to === "iranian_individual") {
    await on(`INSERT INTO iranian_national_identity (user_account_id, national_id_number, created_at) VALUES ($1,$2,NOW())`, [userAccountId, details.nationalId]);
    await on(
      `INSERT INTO mobile_contact (mobile_contact_id, user_account_id, e164_number, country_code, recorded_at)
       SELECT $1::uuid, $2::uuid, $3::text, 'IR', NOW() WHERE NOT EXISTS (SELECT 1 FROM mobile_contact WHERE user_account_id = $2 AND e164_number = $3)`,
      [randomUUID(), userAccountId, details.mobile]);
  }
  if (!("requestId" in change)) return;
  for (const c of cases) {
    await on(`UPDATE verification_case SET status = 'closed', updated_at = NOW() WHERE verification_case_id = $1`, [c.id]);
    await on(
      `INSERT INTO verification_decision_audit (verification_decision_audit_id, verification_case_id, action, outcome, reason,
         decided_by_actor_id, permission_key_used, case_kind, previous_status, new_status, decided_at)
       VALUES ($1,$2,'status_change','category_corrected',$3,$4,'super_admin',$5,$6,'closed',NOW())`,
      [randomUUID(), c.id, change.reference, change.operatorId, c.case_kind, c.status]);
  }
}

/** The same rule as at registration (§3): nothing is moved from one account to another. */
async function assertFree(on: On, userAccountId: string, details: CategoryDetails): Promise<void> {
  const { rows: [taken] } = await on<{ national: boolean; mobile: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM iranian_national_identity WHERE national_id_number = $2 AND user_account_id <> $1) AS national,
       EXISTS (SELECT 1 FROM mobile_contact m JOIN user_account u USING (user_account_id)
         WHERE m.e164_number = $3 AND u.user_account_id <> $1 AND u.registration_lifecycle <> 'deactivated_incomplete') AS mobile`,
    [userAccountId, details.nationalId, details.mobile]);
  if (taken.national) throw duplicate("nationalId");
  if (taken.mobile) throw duplicate("mobile");
}

type RequestRow = { id: string; reference: string; status: string; from: string; to: PersonCategory; created_at: Date };
const REQUEST = `r.category_correction_request_id AS id, r.reference, r.status, r.from_category AS "from", r.to_category AS "to", r.created_at`;
const shown = <T extends RequestRow>({ created_at, from, to, ...row }: T) => ({ ...row, currentCategory: from, targetCategory: to, createdAt: created_at.toISOString() });

/** For the person (D-348 items 1 and 2). */
@Injectable()
export class CategoryCorrectionService {
  constructor(private readonly otp: OtpChallengeService) {}

  /** What this account may do now. `answer` belongs to the newest request; who answered is not shown. */
  async state(userAccountId: string) {
    const account = await accountState(query, userAccountId);
    const { rows: [row] } = await query<RequestRow & { answer: string | null; answered_at: Date | null }>(
      `SELECT ${REQUEST}, e.answer, e.occurred_at AS answered_at FROM category_correction_request r
       LEFT JOIN category_correction_event e ON e.category_correction_request_id = r.category_correction_request_id AND e.answer IS NOT NULL
       WHERE r.user_account_id = $1 ORDER BY r.created_at DESC, r.reference LIMIT 1`, [userAccountId]);
    const newest = row && (({ answered_at, ...rest }) => ({ ...shown(rest), answeredAt: answered_at?.toISOString() ?? null }))(row);
    const open = newest && ["received", "in_review"].includes(newest.status);
    const now = pathOf(account);
    const targets = now.path === "none" ? [] : PERSON_CATEGORIES.filter((category) => category !== account.category);
    return { category: account.category, ...now, targets, openRequest: open ? newest : null, lastAnswered: newest && !open ? newest : null };
  }

  /** Confirms again who owns the account: a code to its e-mail address. */
  async sendCode(userAccountId: string) {
    const account = await accountState(query, userAccountId);
    requirePath(account, "self");
    const { delivered, ...issued } = await this.otp.issueNewChallenge(
      { purpose: CATEGORY_CORRECTION_PURPOSE, userAccountId, deliveryAddress: account.email }, "account type correction");
    if (!delivered) throw new ServiceUnavailableException({ code: "EMAIL_DELIVERY_FAILED", message: "The code could not be sent." });
    return issued;
  }

  /**
   * The code is used up and the category changes together. When the change is refused, the code stays valid. One refusal
   * uses it up: identifiers of another account. Otherwise one code could ask about any number of them.
   */
  async correct(userAccountId: string, input: Input & { challengeId: string; code: string }) {
    const account = await accountState(query, userAccountId);
    requirePath(account, "self");
    const details = detailsFor(input, account);
    const challenge = await this.otp.loadById(input.challengeId);
    if (challenge?.user_account_id !== userAccountId) throw new BadRequestException({ code: "VALIDATION", message: "Challenge invalid" });
    const taken: { refusal?: HttpException } = {};
    await this.otp.verifyOpenChallenge({
      challengeId: input.challengeId, expectedPurpose: CATEGORY_CORRECTION_PURPOSE, code: input.code,
      inSameTransaction: (client) =>
        applyCategory(client, userAccountId, { from: account.category, to: input.targetCategory, details, challengeId: input.challengeId })
          .catch((err) => {
            // Refused before anything was written, so what is committed is the use of the code alone.
            if (!isDuplicate(err)) throw err;
            taken.refusal = err;
          }),
    }).catch((err) => { throw nationalIdTaken(err); });
    if (taken.refusal) throw taken.refusal;
    return { category: input.targetCategory };
  }

  async request(userAccountId: string, input: Input & { reason: string; evidence: string }) {
    const [reason, evidence] = [input.reason.trim(), input.evidence.trim()];
    if (!reason) throw invalid("reason");
    if (!evidence) throw invalid("evidence");
    const account = await accountState(query, userAccountId);
    requirePath(account, "request");
    // Whether another account holds the same identifiers is for the operator: such a request must reach a person.
    const details = detailsFor(input, account);
    const { rows: [row] } = await query<RequestRow>(
      `INSERT INTO category_correction_request AS r (reference, user_account_id, from_category, to_category, reason, evidence, details)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
       ON CONFLICT (user_account_id) WHERE status IN ('received', 'in_review') DO NOTHING RETURNING ${REQUEST}`,
      [`CC-${randomBytes(5).toString("hex").toUpperCase()}`, userAccountId, account.category, input.targetCategory, reason, evidence, JSON.stringify(details)]);
    if (!row) throw conflict("CATEGORY_REQUEST_OPEN", "A request is open already. Wait for its answer.");
    return shown(row);
  }
}

/** For operators: open requests, oldest first, or closed ones, newest first. What the person wrote is in the single request only. */
export async function categoryRequests(open: boolean) {
  const { rows } = await query<RequestRow & { total: number }>(
    `SELECT ${REQUEST}, count(*) OVER ()::int AS total FROM category_correction_request r
     WHERE (r.status IN ('received', 'in_review')) = $1 ORDER BY r.created_at ${open ? "ASC" : "DESC"} LIMIT ${LIST}`, [open]);
  return { total: rows[0]?.total ?? 0, requests: rows.map(({ total: _total, ...row }) => shown(row)) };
}

const notFound = () => new NotFoundException({ code: "CATEGORY_REQUEST_NOT_FOUND", message: "No such request" });

/** The national code is shown by its last four digits, as in the directory: the registry inquiry checks it afterwards, not the operator. */
const masked = ({ nationalId, mobile, ...rest }: CategoryDetails) => ({
  ...rest, ...(nationalId ? { nationalIdMasked: `***${nationalId.slice(-4)}` } : {}), ...(mobile ? { mobileMasked: maskE164(mobile) } : {}),
});

export async function categoryRequest(id: string) {
  const { rows: [found] } = await query<RequestRow & { reason: string; evidence: string; details: CategoryDetails; userAccountId: string; partyId: string | null }>(
    `SELECT ${REQUEST}, r.reason, r.evidence, r.details, r.user_account_id AS "userAccountId", u.trading_party_id AS "partyId"
     FROM category_correction_request r JOIN user_account u USING (user_account_id) WHERE r.category_correction_request_id = $1`, [id]);
  if (!found) throw notFound();
  const { partyId, details, ...row } = found;
  // Only what identity-service knows. All of it stays with the party, like the commitments that other services hold.
  const party = partyId ? { restrictions: await restrictionReasons(partyId), feeDebt: await feeDebtReason(partyId) } : null;
  const { rows: changes } = await query<{ from: string; to: string; byRequest: boolean; at: Date }>(
    `SELECT from_category AS "from", to_category AS "to", category_correction_request_id IS NOT NULL AS "byRequest", changed_at AS at
     FROM account_category_change WHERE user_account_id = $1 ORDER BY changed_at`, [row.userAccountId]);
  const { rows: cases } = await query<{ id: string; caseKind: string; status: string }>(
    `SELECT verification_case_id AS id, case_kind AS "caseKind", status FROM verification_case WHERE user_account_id = $1 ORDER BY created_at`, [row.userAccountId]);
  const { rows: events } = await query<{ status: string; operatorId: string; answer: string | null; evidenceCheck: string | null; at: Date }>(
    `SELECT status, operator_id AS "operatorId", answer, evidence_check AS "evidenceCheck", occurred_at AS at
     FROM category_correction_event WHERE category_correction_request_id = $1 ORDER BY occurred_at`, [id]);
  return { ...shown(row), details: masked(details), party, cases, changes: changes.map(({ at, ...change }) => ({ ...change, at: at.toISOString() })), events: events.map(({ at, ...event }) => ({ ...event, at: at.toISOString() })) };
}

/**
 * One step of the Super Admin: take a request into review, then approve or decline it. An approval changes the category in
 * the same transaction; when the change is refused, the request stays in review and nothing else is recorded.
 */
export async function moveCategoryRequest(
  operatorId: string, id: string, step: { status: "in_review" } | { status: "approved"; answer: string; evidenceCheck: string } | { status: "declined"; answer: string },
) {
  const answer = "answer" in step ? step.answer.trim() : null;
  const evidenceCheck = "evidenceCheck" in step ? step.evidenceCheck.trim() : null;
  if (answer === "") throw invalid("answer");
  if (evidenceCheck === "") throw invalid("evidenceCheck");
  const from = step.status === "in_review" ? "received" : "in_review";
  return withTransaction(async (client) => {
    const { rows: [row] } = await client.query<{ user_account_id: string; from: string; to: PersonCategory; details: CategoryDetails; reference: string }>(
      `UPDATE category_correction_request SET status = $2 WHERE category_correction_request_id = $1 AND status = $3
       RETURNING user_account_id, from_category AS "from", to_category AS "to", details, reference`, [id, step.status, from]);
    if (!row) {
      const { rows: [now] } = await client.query<{ status: string }>(`SELECT status FROM category_correction_request WHERE category_correction_request_id = $1`, [id]);
      if (!now) throw notFound();
      throw conflict("CATEGORY_REQUEST_CHANGED", `The request is ${now.status}; this step needs one that is ${from}`);
    }
    await client.query(
      `INSERT INTO category_correction_event (category_correction_request_id, status, operator_id, answer, evidence_check) VALUES ($1,$2,$3,$4,$5)`,
      [id, step.status, operatorId, answer, evidenceCheck]);
    if (step.status === "approved") {
      await applyCategory(client, row.user_account_id, { from: row.from, to: row.to, details: row.details, requestId: id, operatorId, reference: row.reference });
    }
    return { id, status: step.status };
  }).catch((err) => { throw err instanceof HttpException ? err : nationalIdTaken(err); });
}
