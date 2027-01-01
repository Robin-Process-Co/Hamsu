/**
 * The code that confirms a competition result (D-291) on an isolated database. Synthetic identities;
 * the code goes to a fake sender only.
 */
import "reflect-metadata";
import { strict as assert } from "assert";
import { HttpException } from "@nestjs/common";
import { v4 as uuidv4 } from "uuid";
import { query, withTransaction } from "../db";
import { OtpChallengeService, RESULT_CONFIRMATION_PURPOSE, type OtpSendOutcome } from "../otp/otp-challenge.service";
import { OTP_ACCOUNT_MAX_SENDS_PER_DAY, OTP_ACCOUNT_MAX_SENDS_PER_HOUR } from "../otp/otp-policy";
import { closePool, resetIdentitySchemaForTests } from "../otp/otp-test-harness";
import { ParticipationContextService } from "../participation/participation-context.service";
import { createParty } from "../participation/trading-party";
import { TEST_CODES_PER_CONFIRMATION, TEST_CODES_PER_DAY, testNumber } from "./test-number";
import {
  ResultConfirmationService, setConfirmationCodeSender, type CodeSent, type Confirmation, type ConfirmationCodeSender,
} from "./result-confirmation.service";

const otp = new OtpChallengeService();
const service = new ResultConfirmationService(otp, new ParticipationContextService());

type Refusal = { code: string; status: number; retry_at?: string | null; resend_available_at?: string };
async function refusal(work: Promise<unknown>): Promise<Refusal> {
  try {
    await work;
  } catch (err) {
    if (!(err instanceof HttpException)) throw err;
    return { ...(err.getResponse() as Refusal), status: err.getStatus() };
  }
  return { code: "ok", status: 200 };
}
const code = async (work: Promise<unknown>) => (await refusal(work)).code;

let seq = 0;
async function account(category: string): Promise<string> {
  const id = uuidv4();
  seq += 1;
  await query(
    `INSERT INTO user_account (user_account_id, account_category, email, email_verified_at, password_set_at, password_hash,
       registration_lifecycle, status, is_foreign, created_at, updated_at)
     VALUES ($1,$2,$3,NOW(),NOW(),'x','active_restricted','active',FALSE,NOW(),NOW())`, [id, category, `confirmer${seq}@example.test`]);
  await query(
    `INSERT INTO mobile_contact (mobile_contact_id, user_account_id, e164_number, country_code, is_primary, recorded_at, access_verified_at)
     VALUES ($1,$2,$3,'IR',TRUE,NOW(),NOW())`, [uuidv4(), id, `+98912000000${seq}`]);
  return id;
}
async function approvedCase(partyType: string, subject: string, userId: string, kind: string): Promise<string> {
  const id = uuidv4();
  await query(
    `INSERT INTO verification_case (verification_case_id, party_type, party_id, user_account_id, case_kind, status, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,'approved',NOW(),NOW())`, [id, partyType, subject, userId, kind]);
  return id;
}
async function person(nationalId: string): Promise<{ user: string; party: string }> {
  const user = await account("iranian_individual");
  const caseId = await approvedCase("natural_person", user, user, "iranian_individual_kyc");
  const party = await withTransaction((c) => createParty(c, "natural_person", caseId, [
    { scheme: "ir_person_national_id", issuingCountry: "IR", value: nationalId }]));
  await query(`UPDATE user_account SET trading_party_id = $2 WHERE user_account_id = $1`, [user, party]);
  return { user, party };
}
async function company(user: string): Promise<{ org: string; party: string }> {
  const org = uuidv4();
  await query(
    `INSERT INTO organization (organization_id, legal_name, country_of_incorporation, company_registration_info, created_at, updated_at)
     VALUES ($1,'Synthetic Co','IR','synthetic',NOW(),NOW())`, [org]);
  const caseId = await approvedCase("legal_entity", org, user, "company_kyb");
  await approvedCase("legal_entity", org, user, "ceo_kyc");
  const party = await withTransaction((c) => createParty(c, "legal_entity", caseId, [
    { scheme: "ir_company_national_id", issuingCountry: "IR", value: "10101010101" }]));
  await query(`UPDATE organization SET trading_party_id = $2 WHERE organization_id = $1`, [org, party]);
  return { org, party };
}
async function authorize(user: string, org: string): Promise<string> {
  const id = uuidv4();
  await query(
    `INSERT INTO organization_membership (membership_id, organization_id, user_account_id, status, created_at, updated_at)
     VALUES ($1,$2,$3,'active',NOW(),NOW())`, [uuidv4(), org, user]);
  await query(`UPDATE representative_authority SET is_active_v1 = FALSE, status = 'superseded' WHERE organization_id = $1 AND is_active_v1`, [org]);
  await query(
    `INSERT INTO representative_authority (representative_authority_id, organization_id, user_account_id, status, is_active_v1,
       signing_authority_status, created_at, updated_at) VALUES ($1,$2,$3,'active',TRUE,'established',NOW(),NOW())`, [id, org, user]);
  return id;
}
const count = async (what: string) => Number((await query<{ n: string }>(`SELECT count(*) AS n FROM ${what}`)).rows[0].n);
/** Moves every earlier code back, so that the next one is not too early. */
const pass = (interval = "2 minutes") => query(`UPDATE auth_challenge SET created_at = created_at - $1::interval`, [interval]);
/** Until this many statements wait for a lock. */
async function waiting(n: number): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if ((await count(`pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)) >= n) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("the statement did not wait");
}
const other = (right: string) => (right === "123456" ? "654321" : "123456");

async function run() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required for result-confirmation.test.ts");
  await resetIdentitySchemaForTests();
  // The rules of a real transaction; those of Stage have a part of their own at the end.
  process.env.HAMSU_APP_ENV = "development";
  const sent: Array<Parameters<ConfirmationCodeSender>[0]> = [];
  const answering = (outcome: OtpSendOutcome): ConfirmationCodeSender => async (m) => { sent.push(m); return outcome; };
  const ask = async (input: Confirmation, outcome = "accepted"): Promise<CodeSent & { code: string }> => {
    const answer = await service.sendCode(input);
    assert.ok("request_id" in answer);
    assert.equal(answer.send_outcome, outcome);
    return { ...answer, code: sent[sent.length - 1].code };
  };
  const check = (input: Confirmation, asked: { request_id: string }, given: string) =>
    service.check({ ...input, requestId: asked.request_id, code: given });

  const { user, party } = await person("0012345678");
  const { user: stranger, party: strangerParty } = await person("0011223344");
  const winner = (changes: Partial<Confirmation> = {}): Confirmation => ({
    confirmationId: uuidv4(), role: "winner", partyId: party, accountId: user, ...changes,
  });

  // Closed without a sender: nothing is made. Only the account that acts for exactly this party gets a code.
  const mine = winner();
  assert.deepEqual([await code(service.sendCode(mine)), await count("auth_challenge"), await count("result_confirmation")], ["SMS_NOT_AVAILABLE", 0, 0]);
  setConfirmationCodeSender(answering("accepted"));
  assert.equal(await code(service.sendCode({ ...mine, accountId: stranger })), "NOT_ACTING_FOR_PARTY");
  assert.equal(await code(service.sendCode({ ...mine, accountId: await account("iranian_individual") })), "IDENTITY_NOT_VERIFIED");
  await query(`UPDATE mobile_contact SET access_verified_at = NULL WHERE user_account_id = $1`, [user]);
  assert.equal(await code(service.sendCode(mine)), "MOBILE_NOT_VERIFIED");
  await query(`UPDATE mobile_contact SET access_verified_at = NOW() WHERE user_account_id = $1`, [user]);
  assert.deepEqual([sent.length, await service.close(mine)], [0, { verified: null }]);

  // The first code fixes role and party. A second one is too early, then it replaces the first and keeps its wrong attempts.
  const first = await ask(mine);
  assert.deepEqual([sent[0].mobileE164, first.attempts_left], ["+989120000001", 5]);
  for (const changed of [{ role: "organizer" as const }, { partyId: strangerParty, accountId: stranger }]) {
    assert.equal(await code(service.sendCode({ ...mine, ...changed })), "CONFIRMATION_MISMATCH");
    assert.equal(await code(check({ ...mine, ...changed }, first, first.code)), "CONFIRMATION_MISMATCH");
    assert.equal(await code(service.close({ ...mine, ...changed })), "CONFIRMATION_MISMATCH");
  }
  const early = await refusal(service.sendCode(mine));
  assert.deepEqual([early.code, early.status, early.resend_available_at], ["CODE_RESEND_TOO_EARLY", 429, first.resend_available_at]);
  assert.equal(await code(check(mine, first, other(first.code))), "CODE_INVALID");
  await pass();
  const second = await ask(mine);
  assert.equal(second.attempts_left, 4);
  assert.equal(await code(check(mine, first, first.code)), "CODE_INVALID", "the earlier code is void");
  assert.equal(await count(`auth_challenge WHERE status = 'open'`), 1);
  // The request of another account or confirmation, and any other purpose, do not open it.
  assert.equal(await code(check({ ...mine, accountId: stranger }, second, second.code)), "CODE_INVALID");
  assert.equal(await code(check(winner(), second, second.code)), "CODE_INVALID");
  const challenge = (await query<{ id: string }>(`SELECT challenge_id AS id FROM auth_challenge WHERE status = 'open'`)).rows[0].id;
  assert.equal(await code(otp.verifyOpenChallenge({ challengeId: challenge, expectedPurpose: "undertaking_acceptance", code: second.code })), "VALIDATION");
  assert.equal(await code(otp.resend(challenge)), "VALIDATION", "never sent again by e-mail");

  // The number changed after the code was sent: nothing is confirmed and the code is not used up.
  await query(`UPDATE mobile_contact SET e164_number = '+989120000099' WHERE user_account_id = $1`, [user]);
  assert.equal(await code(check(mine, second, second.code)), "CONFIRMER_CHANGED");
  await query(`UPDATE mobile_contact SET e164_number = '+989120000001' WHERE user_account_id = $1`, [user]);
  assert.equal(await count("result_confirmation_evidence"), 0);

  // The right code twice at once: one evidence row, one answer. Repeats need no right code and send nothing.
  const [done, twin] = await Promise.all([check(mine, second, second.code), check(mine, second, second.code)]);
  assert.deepEqual(twin, done);
  assert.equal(done.authority_id, null);
  assert.deepEqual(await check(mine, second, other(second.code)), done);
  const messages = sent.length;
  assert.deepEqual(await service.sendCode(mine), done);
  assert.equal(sent.length, messages);
  for (let i = 0; i < 2; i += 1) {
    assert.deepEqual(await service.close(mine), { verified: { ...done, account_id: user } }, "the same answer each time");
    assert.deepEqual(await service.sendCode(mine), done);
  }
  assert.equal(await count("result_confirmation_evidence"), 1);

  // An organizer set of the same person is a confirmation of its own, with its own limits.
  const set = winner({ role: "organizer" });
  const forSet = await ask(set);
  assert.equal(forSet.attempts_left, 5);
  // Five wrong codes stop this confirmation for a while and no other one; the count then starts anew.
  for (let i = 0; i < 4; i += 1) assert.equal(await code(check(set, forSet, other(forSet.code))), "CODE_INVALID");
  const stopped = await refusal(check(set, forSet, other(forSet.code)));
  assert.deepEqual([stopped.code, stopped.status], ["CODE_ATTEMPTS_EXCEEDED", 429]);
  assert.ok(Date.parse(stopped.retry_at ?? "") > Date.now() + 14 * 60_000);
  assert.equal(await code(check(set, forSet, forSet.code)), "CODE_INVALID");
  await pass();
  const paused = await refusal(service.sendCode(set));
  assert.deepEqual([paused.code, paused.retry_at], ["CODE_ATTEMPTS_EXCEEDED", stopped.retry_at]);
  assert.ok((await ask(winner())).request_id, "another confirmation of the same account");
  await query(`UPDATE auth_challenge SET restricted_until = NOW() - INTERVAL '1 second' WHERE restricted_until IS NOT NULL`);
  assert.equal((await ask(set)).attempts_left, 5);

  // Closing voids the open code. A check that already runs is waited for and is then in the answer.
  const ending = winner();
  const last = await ask(ending);
  assert.deepEqual(await service.close(ending), { verified: null });
  assert.equal(await code(check(ending, last, last.code)), "CODE_INVALID");
  await pass();
  const extended = await ask(ending);
  const held: { closing?: ReturnType<typeof service.close> } = {};
  await withTransaction(async (client) => {
    // Holds the account, so that the check stops between using the code and writing the evidence.
    await client.query(`SELECT 1 FROM user_account WHERE user_account_id = $1 FOR UPDATE`, [user]);
    const running = check(ending, extended, extended.code);
    await waiting(1);
    held.closing = service.close(ending);
    await waiting(2);
    void running.catch(() => undefined);
  });
  const closed = (await held.closing)?.verified;
  assert.ok(closed);
  assert.equal(closed.evidence_id, (await check(ending, extended, extended.code)).evidence_id);

  // A new code that replaces the open one, but is not committed yet, is waited for and closed as well.
  const crossing = winner();
  await ask(crossing);
  await pass();
  const late: { sending?: ReturnType<typeof service.sendCode>; closing?: ReturnType<typeof service.close> } = {};
  await withTransaction(async (client) => {
    // The new row refers to the account, so its insert waits here, after the earlier code was replaced.
    await client.query(`SELECT 1 FROM user_account WHERE user_account_id = $1 FOR UPDATE`, [user]);
    late.sending = service.sendCode(crossing);
    await waiting(1);
    late.closing = service.close({ ...crossing, confirmationId: crossing.confirmationId.toUpperCase() });
    await waiting(2);
  });
  assert.deepEqual(await late.closing, { verified: null });
  const crossed = await late.sending;
  assert.ok(crossed && "request_id" in crossed);
  assert.equal(await count(`auth_challenge WHERE subject_id = '${crossing.confirmationId}' AND status = 'open'`), 0);
  assert.equal(await code(check(crossing, crossed, sent[sent.length - 1].code)), "CODE_INVALID");
  assert.deepEqual(await service.close(crossing), { verified: null });

  // A new code asked for during the fifth wrong attempt meets the pause and brings no new attempts.
  const guessing = winner();
  const guessed = await ask(guessing);
  for (let i = 0; i < 4; i += 1) assert.equal(await code(check(guessing, guessed, other(guessed.code))), "CODE_INVALID");
  await pass();
  const racing: { fifth?: Promise<string>; renewed?: Promise<string> } = {};
  await withTransaction(async (client) => {
    await client.query(`SELECT 1 FROM auth_challenge WHERE subject_id = $1 AND status = 'open' FOR UPDATE`, [guessing.confirmationId]);
    racing.fifth = code(check(guessing, guessed, other(guessed.code)));
    await waiting(1);
    racing.renewed = code(service.sendCode(guessing));
    await waiting(2);
  });
  assert.deepEqual([await racing.fifth, await racing.renewed], ["CODE_ATTEMPTS_EXCEEDED", "CODE_ATTEMPTS_EXCEEDED"]);
  assert.equal(await count(`auth_challenge WHERE subject_id = '${guessing.confirmationId}'`), 1);

  // Not sent: said so, and that code is dead. Unknown: the message may have arrived and its code is good.
  for (const outcome of ["refused", "unavailable"] as const) {
    setConfirmationCodeSender(answering(outcome));
    const failed = await refusal(service.sendCode(winner()));
    assert.deepEqual([failed.code, failed.status], ["SMS_NOT_SENT", 503]);
    assert.ok(failed.resend_available_at);
  }
  setConfirmationCodeSender(async (m) => { sent.push(m); throw new Error("no answer"); });
  const unsure = winner();
  const arrived = await ask(unsure, "unknown");
  assert.ok((await check(unsure, arrived, arrived.code)).verified_at);
  assert.equal(new Set(sent.map((m) => m.messageKey)).size, sent.length, "a new key for every code");
  setConfirmationCodeSender(answering("accepted"));

  // A company confirms through its representative of that moment; a replaced one cannot finish.
  const former = await account("legal_entity_operator");
  const next = await account("legal_entity_operator");
  const { org, party: companyParty } = await company(former);
  const deal = winner({ partyId: companyParty, accountId: former });
  assert.equal(await code(service.sendCode(deal)), "REPRESENTATIVE_NOT_AUTHORIZED");
  await authorize(former, org);
  const unfinished = await ask(deal);
  const authority = await authorize(next, org);
  assert.equal(await code(check(deal, unfinished, unfinished.code)), "REPRESENTATIVE_NOT_AUTHORIZED");
  await pass();
  const finishing = await ask({ ...deal, accountId: next });
  const confirmed = await check({ ...deal, accountId: next }, finishing, finishing.code);
  assert.equal(confirmed.authority_id, authority);
  assert.equal(await code(service.sendCode(deal)), "REPRESENTATIVE_NOT_AUTHORIZED", "the former one reads nothing");
  // The confirmation is the company's: the next representative finds it, and so does the one who gave it.
  const third = await account("legal_entity_operator");
  await authorize(third, org);
  assert.deepEqual(await service.sendCode({ ...deal, accountId: third }), confirmed);
  assert.deepEqual(await check({ ...deal, accountId: next }, finishing, finishing.code), confirmed);

  // Limits: 5 codes an hour for one confirmation, and one account has a limit over all of its confirmations.
  const { user: busy, party: busyParty } = await person("0087654321");
  const many = () => winner({ partyId: busyParty, accountId: busy });
  const one = many();
  for (let i = 0; i < 5; i += 1) { await ask(one); await pass(); }
  assert.deepEqual([(await refusal(service.sendCode(one))).code, (await refusal(service.sendCode(one))).status], ["CODE_SEND_LIMIT", 429]);
  for (let i = 5; i < OTP_ACCOUNT_MAX_SENDS_PER_HOUR; i += 1) await ask(many());
  assert.equal(await code(service.sendCode(many())), "CODE_SEND_LIMIT");
  assert.ok((await ask(winner({ partyId: strangerParty, accountId: stranger }))).request_id, "another account is not affected");
  await pass("2 hours");
  for (let i = OTP_ACCOUNT_MAX_SENDS_PER_HOUR; i < OTP_ACCOUNT_MAX_SENDS_PER_DAY; i += 1) {
    if (i === 2 * OTP_ACCOUNT_MAX_SENDS_PER_HOUR) await pass("2 hours");
    await ask(many());
  }
  await pass("2 hours");
  assert.equal(await code(service.sendCode(many())), "CODE_SEND_LIMIT");

  // Everything is kept as it was written, and every code belongs to its confirmation.
  for (const table of ["result_confirmation", "result_confirmation_request", "result_confirmation_evidence"]) {
    await assert.rejects(() => query(`DELETE FROM ${table}`), /permanent/);
  }
  await assert.rejects(() => query(`UPDATE result_confirmation_evidence SET verified_at = NOW()`), /permanent/);
  assert.equal(await count(`auth_challenge WHERE subject_id IS NULL OR purpose <> '${RESULT_CONFIRMATION_PURPOSE}'`), 0);

  // ---- Stage (D-362): one number of the test for everybody, listed test accounts only ----
  const ONE = "+989120009999"; // synthetic
  for (const [env, expected] of [
    [{ HAMSU_APP_ENV: "stage", RESULT_CONFIRMATION_TEST_MOBILE: ONE }, ONE], [{ HAMSU_APP_ENV: "stage", RESULT_CONFIRMATION_TEST_MOBILE: "09120009999" }, ONE],
    [{ HAMSU_APP_ENV: "stage" }, null], [{ HAMSU_APP_ENV: "stage", RESULT_CONFIRMATION_TEST_MOBILE: "" }, null],
    ...[`${ONE} `, `${ONE},${ONE}`, "+98912000999", "9120009999", "+14155550100", "۰۹۱۲۰۰۰۹۹۹۹", `${ONE}\n`].map((wrong) =>
      [{ HAMSU_APP_ENV: "stage", RESULT_CONFIRMATION_TEST_MOBILE: wrong }, null] as const),
    ...[undefined, "production", "development", "staging"].map((name) =>
      [{ HAMSU_APP_ENV: name, RESULT_CONFIRMATION_TEST_MOBILE: ONE }, null] as const),
  ] as const) assert.equal(testNumber(env), expected, JSON.stringify(env));

  await query(`UPDATE auth_challenge SET created_at = created_at - INTERVAL '2 days'`);
  Object.assign(process.env, { HAMSU_APP_ENV: "stage", SYNTHETIC_PARTICIPATION_ENABLED: "true" });
  const tester = async () => {
    const id = await account("iranian_individual");
    await query(`UPDATE mobile_contact SET access_verified_at = NULL WHERE user_account_id = $1`, [id]);
    const made = await withTransaction((c) => c.query<{ id: string }>(`INSERT INTO trading_party (party_type) VALUES ('natural_person') RETURNING trading_party_id AS id`));
    await query(`UPDATE user_account SET trading_party_id = $2 WHERE user_account_id = $1`, [id, made.rows[0].id]);
    await query(
      `INSERT INTO synthetic_test_account (user_account_id, reason, added_by, added_at, ends_at, test_verified_at, test_verified_by, test_verify_reason)
       VALUES ($1,'Synthetic','operator',NOW(),NOW() + INTERVAL '1 day',NOW(),'operator','Synthetic')`, [id]);
    return { accountId: id, partyId: made.rows[0].id };
  };
  const [organizer, buyer] = [await tester(), await tester()];
  const before = sent.length;
  const ofOrganizer = winner({ ...organizer, role: "organizer" });
  assert.equal(await code(service.sendCode(ofOrganizer)), "SMS_NOT_AVAILABLE", "without the number nothing is sent");
  process.env.RESULT_CONFIRMATION_TEST_MOBILE = ONE;
  assert.equal(await code(service.sendCode(winner())), "SYNTHETIC_ACCOUNT_REQUIRED", "a verified account that is not listed");
  assert.equal(await code(service.sendCode({ ...ofOrganizer, accountId: buyer.accountId })), "NOT_ACTING_FOR_PARTY");
  assert.equal(sent.length, before);

  // The organizer, then the winner: two codes, both to the one number, and the number stands in no record.
  const askedFirst = await ask(ofOrganizer);
  const ofBuyer = winner(buyer);
  const askedSecond = await ask(ofBuyer);
  assert.deepEqual(sent.slice(before).map((m) => m.mobileE164), [ONE, ONE]);
  assert.ok((await check(ofOrganizer, askedFirst, askedFirst.code)).evidence_id);
  assert.equal(await code(check(ofBuyer, askedSecond, other(askedSecond.code))), "CODE_INVALID");
  assert.ok((await check(ofBuyer, askedSecond, askedSecond.code)).evidence_id);
  assert.equal(await count(`result_confirmation_request WHERE mobile_e164 = '${ONE}'`), 0);
  assert.equal(await count(`auth_challenge a WHERE a::text LIKE '%9120009999%'`), 0);

  // Two are used. One confirmation has its own limit, and a try that sent nothing counts as well.
  const limited = winner(buyer);
  setConfirmationCodeSender(answering("unavailable"));
  assert.equal(await code(service.sendCode(limited)), "SMS_NOT_SENT");
  setConfirmationCodeSender(answering("accepted"));
  for (let i = 1; i < TEST_CODES_PER_CONFIRMATION; i += 1) { await pass(); await ask(limited); }
  await pass();
  assert.equal(await code(service.sendCode(limited)), "CODE_SEND_LIMIT");
  // One is left for all accounts: of two at once, one gets it.
  assert.equal(await count(`auth_challenge WHERE created_at > NOW() - INTERVAL '24 hours'`), TEST_CODES_PER_DAY - 1);
  const atOnce = await Promise.all([organizer, buyer].map((who) => code(service.sendCode(winner(who)))));
  assert.deepEqual(atOnce.sort(), ["CODE_SEND_LIMIT", "ok"]);
  assert.equal(await code(service.sendCode(winner(organizer))), "CODE_SEND_LIMIT");

  // The end of the listing and the switch end it at once.
  await pass("2 days");
  await query(`UPDATE synthetic_test_account SET ended_at = NOW(), ended_by = 'operator', end_reason = 'Synthetic' WHERE user_account_id = $1`, [buyer.accountId]);
  assert.equal(await code(service.sendCode(winner(buyer))), "SYNTHETIC_ACCOUNT_REQUIRED");
  process.env.SYNTHETIC_PARTICIPATION_ENABLED = "false";
  assert.equal(await code(service.sendCode(winner(organizer))), "SYNTHETIC_ACCOUNT_REQUIRED");
  process.env.SYNTHETIC_PARTICIPATION_ENABLED = "true";
  // The real sender is off by its own switch.
  setConfirmationCodeSender(null);
  assert.equal(await code(service.sendCode(winner(organizer))), "SMS_NOT_AVAILABLE");

  await closePool();
  console.log("result-confirmation.test.ts: ok");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
