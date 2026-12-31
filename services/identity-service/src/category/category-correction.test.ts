/** Correcting the category of a person's account (D-348): alone, by request, and what must not move. Isolated database. */
import "reflect-metadata";
import { strict as assert } from "assert";
import { HttpException, Module, ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { v4 as uuidv4 } from "uuid";
import { query, withTransaction } from "../db";
import { KycService } from "../kyc/kyc.service";
import { OtpChallengeService } from "../otp/otp-challenge.service";
import { closePool, insertOpenChallengeFixture, resetIdentitySchemaForTests } from "../otp/otp-test-harness";
import { ParticipationContextService } from "../participation/participation-context.service";
import { recordRestriction, restrictionReasons } from "../participation/party-restriction";
import { createParty } from "../participation/trading-party";
import { SessionService } from "../session.service";
import { SupportService } from "../support.service";
import { VerificationStatusService } from "../verification-status.service";
import {
  CATEGORY_CORRECTION_PURPOSE, CategoryCorrectionService, categoryRequest, categoryRequests, lockApplicant, moveCategoryRequest, type PersonCategory,
} from "./category-correction";
import { CategoryCorrectionCommandController, CategoryCorrectionController } from "./category-correction.controller";

const { adminRealm } = require("../../../../packages/shared/test/admin-tokens.cjs");
const CLIENT = "hamsu-admin-kyc-command";
const AUDIENCE = "hamsu-identity-kyc-command";
const CODE = "482913";
const otp = new OtpChallengeService();
const service = new CategoryCorrectionService(otp);
const support = new SupportService();
const code = (work: Promise<unknown>) => work.then(() => "ok", (err) => {
  if (!(err instanceof HttpException)) throw err;
  return (err.getResponse() as { code: string }).code;
});

@Module({
  controllers: [CategoryCorrectionController, CategoryCorrectionCommandController],
  providers: [{ provide: SessionService, useValue: { loadActiveSession: async () => null } }, { provide: CategoryCorrectionService, useValue: service }],
})
class OnlyCategoryCorrection {}

async function account(category: PersonCategory | "legal_entity_operator", identity?: { nationalId: string; mobile: string }) {
  const id = uuidv4();
  await query(
    `INSERT INTO user_account (user_account_id, account_category, email, email_verified_at, password_set_at, password_hash, first_name, last_name,
       nationality_country_code, registration_lifecycle, status, is_foreign, created_at, updated_at)
     VALUES ($1,$2,$3,NOW(),NOW(),'x','Synthetic','Person',$4,'active_restricted','active',$5,NOW(),NOW())`,
    [id, category, `${id}@example.test`, category === "non_iranian_individual" ? "AE" : null, category !== "iranian_individual"]);
  if (identity) {
    await query(`INSERT INTO iranian_national_identity (user_account_id, national_id_number, created_at) VALUES ($1,$2,NOW())`, [id, identity.nationalId]);
    await query(`INSERT INTO mobile_contact (mobile_contact_id, user_account_id, e164_number, country_code, recorded_at) VALUES ($1,$2,$3,'IR',NOW())`, [uuidv4(), id, identity.mobile]);
  }
  return id;
}
const row = async (id: string) => (await query<Record<string, any>>(`SELECT * FROM user_account WHERE user_account_id = $1`, [id])).rows[0];
const nationalIdOf = async (id: string) =>
  (await query<{ n: string }>(`SELECT national_id_number AS n FROM iranian_national_identity WHERE user_account_id = $1`, [id])).rows[0]?.n;
const challenge = async (id: string, purpose = CATEGORY_CORRECTION_PURPOSE) =>
  (await insertOpenChallengeFixture({ purpose, userAccountId: id, plaintextCode: CODE })).challengeId;
const openCase = async (id: string, kind: string, status = "under_review") => {
  const caseId = uuidv4();
  await query(
    `INSERT INTO verification_case (verification_case_id, party_type, party_id, user_account_id, case_kind, status, created_at, updated_at)
     VALUES ($1,'natural_person',$2,$2,$3,$4,NOW(),NOW())`, [caseId, id, kind, status]);
  return caseId;
};
const statusOf = async (caseId: string) => (await query<{ s: string }>(`SELECT status AS s FROM verification_case WHERE verification_case_id = $1`, [caseId])).rows[0].s;
/** The registry confirmed the present national code of the account. */
async function confirmed(id: string, caseId: string) {
  const checkId = uuidv4();
  await query(`INSERT INTO verification_check (verification_check_id, verification_case_id, check_purpose, result, recorded_at) VALUES ($1,$2,'national_identity','matched',clock_timestamp())`, [checkId, caseId]);
  await query(`INSERT INTO identity_inquiry_result (verification_check_id, national_code, birth_date, life_status) VALUES ($1,$2,'1371/06/18','alive')`, [checkId, await nationalIdOf(id)]);
}
const words = { reason: " Chosen by mistake ", evidence: " A national card " };
const approve = { status: "approved" as const, answer: "Corrected", evidenceCheck: "Card seen" };
async function approved(id: string, target: Parameters<CategoryCorrectionService["request"]>[1]) {
  const request = await service.request(id, target);
  await moveCategoryRequest("sa", request.id, { status: "in_review" });
  return { request, outcome: await code(moveCategoryRequest("sa", request.id, approve)) };
}

async function alone() {
  const id = await account("iranian_individual", { nationalId: "0012345678", mobile: "+989120000001" });
  const before = await row(id);
  assert.deepEqual(await service.state(id), { category: "iranian_individual", path: "self", reason: null, targets: ["non_iranian_individual"], openRequest: null, lastAnswered: null });
  delete process.env.SMTP_HOST;
  assert.equal(await code(service.sendCode(id)), "EMAIL_DELIVERY_FAILED");
  const foreign = { targetCategory: "non_iranian_individual" as const, nationality: "TR" };
  const correct = async (challengeId: string, input: object = foreign, given = CODE) =>
    code(service.correct(id, { ...foreign, ...input, challengeId, code: given }));

  // Ownership is confirmed by this account's own code for this purpose, and by nothing else.
  const own = await challenge(id);
  assert.equal(await correct(own, {}, "000000"), "VALIDATION");
  assert.equal(await correct(await challenge(id, "sign_in")), "VALIDATION");
  assert.equal(await correct(await challenge(await account("iranian_individual"))), "VALIDATION");
  assert.equal(await correct(own, { nationality: undefined }), "VALIDATION");
  assert.equal(await correct(own, { targetCategory: "iranian_individual" }), "VALIDATION", "the category that it has already");
  assert.equal(await code(service.request(id, { ...foreign, ...words })), "CATEGORY_REQUEST_NOT_NEEDED");
  assert.deepEqual(await row(id), before);

  // Used once, also when it arrives twice.
  assert.deepEqual((await Promise.all([correct(own), correct(own)])).sort().slice(-1), ["ok"]);
  const after = await row(id);
  assert.deepEqual([after.account_category, after.is_foreign, after.nationality_country_code, after.email, after.first_name], ["non_iranian_individual", true, "TR", before.email, "Synthetic"]);
  assert.equal(await nationalIdOf(id), undefined, "free for the person it belongs to");
  const { rows: changes } = await query(`SELECT previous_national_id, challenge_id, closed_case_ids FROM account_category_change WHERE user_account_id = $1`, [id]);
  assert.deepEqual(changes, [{ previous_national_id: "0012345678", challenge_id: own, closed_case_ids: [] }], "one change, with what was there before");
  await assert.rejects(query(`DELETE FROM account_category_change WHERE user_account_id = $1`, [id]));

  // A step that began on the other path does not write a case of it.
  const stale = (kind: string) => code(withTransaction((client) => (new KycService(otp) as any).lockApplicantCase(client, id, kind)));
  assert.deepEqual([await stale("iranian_individual_kyc"), await stale("non_iranian_identity")], ["IDENTITY_DATA_CHANGED", "ok"]);

  // Back again: a national code or mobile of another account is refused and uses the code up; an entry that is missing does not.
  const other = await account("iranian_individual", { nationalId: "0087654321", mobile: "+989120000002" });
  const iranian = { targetCategory: "iranian_individual" as const, nationality: undefined, nationalId: "0012345678", mobile: "09120000001" };
  const back = await challenge(id);
  for (const held of [{ nationalId: "0087654321" }, { mobile: "09120000002" }]) {
    const once = await challenge(id);
    assert.equal(await correct(once, { ...iranian, ...held }), "DUPLICATE_IDENTIFIER");
    assert.equal(await correct(once, iranian), "VALIDATION", "the code is used up");
    assert.equal((await row(id)).account_category, "non_iranian_individual");
  }
  assert.equal(await correct(back, { ...iranian, mobile: undefined }), "VALIDATION");
  assert.equal(await correct(back, iranian), "ok");
  assert.deepEqual([(await row(id)).is_foreign, await nationalIdOf(id), await nationalIdOf(other)], [false, "0012345678", "0087654321"]);
  assert.equal((await query(`SELECT 1 FROM mobile_contact WHERE user_account_id = $1`, [id])).rowCount, 1);

  // A verification that begins at the same moment wins: the check is made when the change is made.
  const late = await challenge(id);
  let changing: Promise<string> | undefined;
  await withTransaction(async (client) => {
    await lockApplicant(client, id, "iranian_individual_kyc");
    changing = correct(late);
    await new Promise((done) => setTimeout(done, 200));
    await client.query(
      `INSERT INTO verification_case (verification_case_id, party_type, party_id, user_account_id, case_kind, status, created_at, updated_at)
       VALUES ($1,'natural_person',$2,$2,'iranian_individual_kyc','in_progress',NOW(),NOW())`, [uuidv4(), id]);
  });
  assert.equal(await changing, "CATEGORY_REVIEW_REQUIRED");
  assert.equal((await row(id)).account_category, "iranian_individual");
  assert.equal((await otp.loadById(late))!.status, "open");
  assert.equal(await code(service.sendCode(id)), "CATEGORY_REVIEW_REQUIRED");

  // Each beginning closes the direct way: an inquiry, a passport, a matched mobile.
  for (const begin of [
    (u: string) => query(`INSERT INTO provider_call_attempt (user_account_id, step, asked_at, finished_at) VALUES ($1,'mobile_match',NOW(),NOW())`, [u]),
    (u: string) => query(`INSERT INTO provider_call_attempt (user_account_id, step) VALUES ($1,'mobile_match')`, [u]),
    (u: string) => query(`UPDATE mobile_contact SET ownership_match_status = 'mismatched' WHERE user_account_id = $1`, [u]),
  ]) {
    const u = await account("iranian_individual", { nationalId: String(1000000000 + Math.floor(Math.random() * 1e9)), mobile: `+98912${Math.floor(1e6 + Math.random() * 8e6)}` });
    assert.equal((await service.state(u)).path, "self");
    await begin(u);
    assert.deepEqual([(await service.state(u)).path, (await service.state(u)).reason], ["request", "VERIFICATION_STARTED"]);
  }
  const company = await account("legal_entity_operator");
  assert.deepEqual([(await service.state(company)).path, (await service.state(company)).reason], ["none", "COMPANY_ACCOUNT"]);
  assert.equal(await code(service.request(company, { ...foreign, ...words })), "CATEGORY_CORRECTION_NOT_POSSIBLE", "another legal person is no correction");
  assert.deepEqual((await service.state(company)).targets, []);
}

async function byRequest() {
  // A foreign account with a party, a restriction and an approved case: all of it stays, and the verification starts again.
  const id = await account("non_iranian_individual");
  const old = await openCase(id, "non_iranian_identity", "approved");
  await query(
    `INSERT INTO passport_document (passport_document_id, user_account_id, country_of_issuance, passport_number, legal_name, nationality_country_codes, birth_date, expires_on, is_current, created_at)
     VALUES ($1,$2,'AE','X1234567','Synthetic Person','{AE}','1992-09-08','2090-01-01',TRUE,NOW())`, [uuidv4(), id]);
  await query(`INSERT INTO identity_policy_version (policy_version, prepared_by) VALUES (1,'maker')`);
  await query(
    `INSERT INTO identity_evidence_rule (policy_version, party_type, identifier_scheme, issuing_country, value_pattern, can_establish_party)
     VALUES (1,'natural_person','passport','AE','[A-Z0-9]+',TRUE)`);
  await query(`UPDATE identity_policy_version SET status = 'approved', approved_by = 'checker', approval_reference = 'synthetic', approved_at = NOW()`);
  // Its passport expired, and the regular check has not run yet.
  const party = await withTransaction((client) =>
    createParty(client, "natural_person", old, [{ scheme: "passport", issuingCountry: "AE", value: "X1234567", expiresOn: "2020-01-01" }]));
  await query(`UPDATE user_account SET trading_party_id = $2 WHERE user_account_id = $1`, [id, party]);
  await withTransaction((client) => recordRestriction(client, party, "verification_revoked", true));
  const restrictions = await restrictionReasons(party);
  assert.deepEqual(restrictions, ["IDENTITY_EXPIRED", "IDENTITY_REVOKED"]);
  assert.equal((await new ParticipationContextService().forAccount(id)).verified, true);

  const target = { targetCategory: "iranian_individual" as const, nationalId: "0499370899", mobile: "09120000009", ...words };
  assert.equal(await code(service.request(id, { ...target, evidence: " " })), "VALIDATION");
  const twice = () => code(service.request(id, target));
  assert.deepEqual((await Promise.all([twice(), twice()])).sort(), ["CATEGORY_REQUEST_OPEN", "ok"]);
  const state = await service.state(id);
  assert.match(state.openRequest!.reference, /^CC-[0-9A-F]{10}$/);
  assert.deepEqual([state.category, state.openRequest!.status, state.openRequest!.targetCategory], ["non_iranian_individual", "received", "iranian_individual"]);
  const requestId = state.openRequest!.id;
  const list = await categoryRequests(true);
  assert.deepEqual([list.total, JSON.stringify(list).includes("0499370899")], [1, false]);
  const full = await categoryRequest(requestId);
  assert.deepEqual([full.reason, full.evidence, full.details, full.party, full.changes, full.cases], ["Chosen by mistake", "A national card",
    { firstName: "Synthetic", lastName: "Person", nationalIdMasked: "***0899", mobileMasked: full.details.mobileMasked }, { restrictions, feeDebt: "FEE_DEBT_UNKNOWN" }, [], [{ id: old, caseKind: "non_iranian_identity", status: "approved" }]]);

  assert.equal(/0499370899|9120000009/.test(JSON.stringify(full)), false, "masked for the operator");

  // No approval without a review and without what was checked.
  assert.equal(await code(moveCategoryRequest("sa", requestId, approve)), "CATEGORY_REQUEST_CHANGED");
  await moveCategoryRequest("sa", requestId, { status: "in_review" });
  assert.equal(await code(moveCategoryRequest("sa", requestId, { ...approve, evidenceCheck: " " })), "VALIDATION");
  assert.equal(await code(moveCategoryRequest("sa", uuidv4(), approve)), "CATEGORY_REQUEST_NOT_FOUND");
  assert.equal((await row(id)).account_category, "non_iranian_individual");

  // The identifiers of another account: nothing changes and the request stays in review.
  const holder = await account("iranian_individual", { nationalId: "0499370899", mobile: "+989120000008" });
  assert.equal(await code(moveCategoryRequest("sa", requestId, approve)), "DUPLICATE_IDENTIFIER");
  assert.deepEqual([(await categoryRequest(requestId)).status, await statusOf(old), await nationalIdOf(holder)], ["in_review", "approved", "0499370899"]);
  await query(`DELETE FROM iranian_national_identity WHERE user_account_id = $1`, [holder]);

  assert.deepEqual((await Promise.all([1, 2].map(() => code(moveCategoryRequest("sa", requestId, approve))))).sort(), ["CATEGORY_REQUEST_CHANGED", "ok"]);
  const after = await row(id);
  assert.deepEqual([after.account_category, after.is_foreign, after.trading_party_id, await nationalIdOf(id)], ["iranian_individual", false, party, "0499370899"]);
  assert.deepEqual(await restrictionReasons(party), restrictions, "no restriction is lifted");
  const { rows: audit } = await query(`SELECT outcome, previous_status, new_status, decided_by_actor_id AS actor, reason FROM verification_decision_audit WHERE verification_case_id = $1`, [old]);
  assert.deepEqual(audit, [{ outcome: "category_corrected", previous_status: "approved", new_status: "closed", actor: "sa", reason: full.reference }]);
  assert.equal(await statusOf(old), "closed");
  assert.deepEqual((await categoryRequest(requestId)).changes.map(({ to, byRequest }) => [to, byRequest]), [["iranian_individual", true]]);
  const context = await new ParticipationContextService().forAccount(id);
  assert.deepEqual([context.partyId, context.verified], [party, false], "the same party, not verified any more");
  const status = (await new VerificationStatusService().forUser(id))!;
  assert.deepEqual([status.verificationCases, status.passportRecorded, status.mobile.ownershipMatchStatus, status.accountCategory], [[], false, "not_checked", "iranian_individual"]);
  const done = await service.state(id);
  assert.deepEqual([done.openRequest, done.lastAnswered!.status, done.lastAnswered!.answer], [null, "approved", "Corrected"]);
  assert.equal(JSON.stringify(done).includes("Card seen"), false, "the check of the operator is not shown");

  // Verified on the new path: the party gets the national code as further evidence and stays the same.
  const fresh = await openCase(id, "iranian_individual_kyc");
  await confirmed(id, fresh);
  await support.decideVerificationCase("op", { verificationCaseId: fresh, outcome: "approved", reason: "Reviewed" });
  assert.equal((await row(id)).trading_party_id, party);
  assert.deepEqual(
    (await query(`SELECT identifier_value AS v FROM trading_party_identifier WHERE trading_party_id = $1 ORDER BY identifier_scheme`, [party])).rows,
    [{ v: "0499370899" }, { v: "X1234567" }]);
  assert.deepEqual(await restrictionReasons(party), restrictions, "nor by the verification on the new path");
  // D-321: a confirmed Iranian citizen does not move to the foreign path, whoever approves.
  const abroad = { targetCategory: "non_iranian_individual" as const, nationality: "AE", ...words };
  const refused = await approved(id, abroad);
  assert.equal(refused.outcome, "IRANIAN_PATH_REQUIRED");
  await moveCategoryRequest("sa", refused.request.id, { status: "declined", answer: "Not possible" });
  assert.equal((await service.state(id)).lastAnswered!.status, "declined");
  assert.equal(await statusOf(fresh), "approved");

  // One party never gets a second national code.
  await query(`DELETE FROM iranian_national_identity WHERE user_account_id = $1`, [id]);
  await query(`INSERT INTO iranian_national_identity (user_account_id, national_id_number, created_at) VALUES ($1,'0013542419',NOW())`, [id]);
  const second = await openCase(id, "iranian_individual_kyc");
  await confirmed(id, second);
  assert.equal(await code(support.decideVerificationCase("op", { verificationCaseId: second, outcome: "approved", reason: "Reviewed" })), "PARTY_IDENTITY_NOT_VERIFIABLE");

  // An account that nobody confirmed as Iranian: its open case is closed, and a closed case cannot be decided.
  const mistaken = await account("iranian_individual", { nationalId: "0076229645", mobile: "+989120000007" });
  const open = await openCase(mistaken, "iranian_individual_kyc");
  assert.equal((await approved(mistaken, abroad)).outcome, "ok");
  assert.deepEqual([(await row(mistaken)).account_category, await nationalIdOf(mistaken), await statusOf(open)], ["non_iranian_individual", undefined, "closed"]);
  assert.equal(await code(support.decideVerificationCase("op", { verificationCaseId: open, outcome: "approved", reason: "Reviewed" })), "CASE_NOT_SUBMITTED");
  return requestId;
}

async function overHttp(closedId: string) {
  const realm = adminRealm({ audience: AUDIENCE, clientId: CLIENT });
  Object.assign(process.env, realm.environment, { KYC_COMMAND_CLIENT_ID: CLIENT, KYC_COMMAND_AUDIENCE: AUDIENCE });
  const app = await NestFactory.create(OnlyCategoryCorrection, { logger: false });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
  await app.listen(0, "127.0.0.1");
  try {
    const url = await app.getUrl();
    const json = { "content-type": "application/json" };
    const post = async (path: string, body: unknown) =>
      (await fetch(`${url}/api/v1/auth/category-correction${path}`, { method: "POST", headers: json, body: JSON.stringify(body) })).status;
    assert.equal((await fetch(`${url}/api/v1/auth/category-correction`)).status, 401);
    const good = { targetCategory: "non_iranian_individual", nationality: "TR", ...words };
    for (const body of [{ ...good, nationality: "IR" }, { ...good, targetCategory: "legal_entity_operator" }, { ...good, nationalId: "0013542418" }, { ...good, operatorId: "x" }]) {
      assert.equal(await post("/request", body), 400, JSON.stringify(body));
    }
    for (const status of [await post("/request", good), await post("/code", {}), await post("", { ...good, reason: undefined, evidence: undefined, challengeId: uuidv4(), code: CODE })]) {
      assert.ok([401, 403].includes(status), String(status));
    }
    const send = async (superAdmin: boolean, path: string, body?: unknown) => {
      const reply = await fetch(`${url}/internal/identity/category-corrections${path}`, {
        method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined,
        headers: { ...realm.headers("kyc:decide", superAdmin ? { realm_access: { roles: ["super_admin"] } } : {}), ...(superAdmin ? { "x-admin-super-admin": "true" } : {}), ...(body ? json : {}) },
      });
      return { status: reply.status, body: (await reply.json()) as any };
    };
    const words2 = { answer: "a", evidenceCheck: "b" };
    for (const [path, body] of [["", undefined], [`/${closedId}`, undefined], [`/${closedId}/take`, {}], [`/${closedId}/approve`, words2], [`/${closedId}/decline`, { answer: "a" }]] as const) {
      assert.equal((await send(false, path, body)).status, 403, path);
    }
    assert.equal((await send(true, "?state=closed")).body.total, 3);
    assert.equal((await send(true, `/${closedId}`)).body.events.length, 2);
    assert.equal((await send(true, `/${closedId}/approve`, { answer: "a" })).status, 400, "what was checked is needed");
    assert.equal((await send(true, `/${closedId}/approve`, words2)).body.code, "CATEGORY_REQUEST_CHANGED");
  } finally {
    await app.close();
  }
}

async function run() {
  await resetIdentitySchemaForTests();
  await alone();
  await overHttp(await byRequest());
  console.log("category correction tests passed");
}

run().then(closePool, async (err) => {
  console.error(err);
  await closePool();
  process.exit(1);
});
