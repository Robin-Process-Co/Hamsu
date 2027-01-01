/**
 * The standing platform-fee undertaking (D-198, D-282) on an isolated database.
 * Synthetic identities and texts; the code goes to a fake sender only.
 */
import "reflect-metadata";
import { strict as assert } from "assert";
import { createHash } from "crypto";
import { HttpException } from "@nestjs/common";
import { v4 as uuidv4 } from "uuid";
import { query, withTransaction } from "../db";
import { OtpChallengeService, UNDERTAKING_PURPOSE, type OtpSendOutcome } from "../otp/otp-challenge.service";
import { closePool, resetIdentitySchemaForTests } from "../otp/otp-test-harness";
import { ParticipationContextService } from "../participation/participation-context.service";
import { createParty } from "../participation/trading-party";
import { publishPending } from "../outbox/event-worker";
import { recordUndertakingsDue, UNDERTAKING_DUE, UndertakingDueWorker } from "./undertaking-due";
import { setUndertakingCodeSender, UndertakingService, type UndertakingCodeSender } from "./undertaking.service";

const otp = new OtpChallengeService();
const service = new UndertakingService(otp, new ParticipationContextService());

async function code(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
    return "ok";
  } catch (err) {
    if (!(err instanceof HttpException)) throw err;
    return (err.getResponse() as { code: string }).code;
  }
}

let seq = 0;
async function account(category: string, mobileVerified = true): Promise<string> {
  const id = uuidv4();
  seq += 1;
  await query(
    `INSERT INTO user_account (user_account_id, account_category, email, email_verified_at, password_set_at, password_hash,
       registration_lifecycle, status, is_foreign, created_at, updated_at)
     VALUES ($1,$2,$3,NOW(),NOW(),'x','active_restricted','active',FALSE,NOW(),NOW())`, [id, category, `signer${seq}@example.test`]);
  await query(
    `INSERT INTO mobile_contact (mobile_contact_id, user_account_id, e164_number, country_code, is_primary, recorded_at, access_verified_at)
     VALUES ($1,$2,$3,'IR',TRUE,NOW(),$4)`, [uuidv4(), id, `+98912000000${seq}`, mobileVerified ? new Date() : null]);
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
async function authorize(user: string, org: string): Promise<void> {
  await query(
    `INSERT INTO organization_membership (membership_id, organization_id, user_account_id, status, created_at, updated_at)
     VALUES ($1,$2,$3,'active',NOW(),NOW())`, [uuidv4(), org, user]);
  await query(`UPDATE representative_authority SET is_active_v1 = FALSE, status = 'superseded' WHERE organization_id = $1 AND is_active_v1`, [org]);
  await query(
    `INSERT INTO representative_authority (representative_authority_id, organization_id, user_account_id, status, is_active_v1,
       signing_authority_status, created_at, updated_at) VALUES ($1,$2,$3,'active',TRUE,'established',NOW(),NOW())`, [uuidv4(), org, user]);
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
/** Stands in for the publication from the Admin Panel, which is not built. */
async function publish(number: number, textFa: string, effective = "NOW()", material = true): Promise<string> {
  return (await query<{ id: string }>(
    `INSERT INTO undertaking_version (kind, version_number, text_fa, text_en, effective_at, published_by, approval_reference, is_material, change_reason)
     VALUES ('platform_fee',$1,$2,'Synthetic text',${effective},'operator-1','approval-1',$3,'Synthetic change') RETURNING undertaking_version_id AS id`, [number, textFa, material])).rows[0].id;
}
const count = async (table: string) => Number((await query<{ n: string }>(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);
/** The limits between two codes have their own tests. */
const passCooldown = () => query(`UPDATE auth_challenge SET created_at = created_at - INTERVAL '2 hours'`);

/** What a later version asks for (D-282), and who is told that an acceptance is due. */
async function changes(accepted: string) {
  // Without the declaration, or without its reason, nothing is published.
  for (const [material, reason] of [[null, "Synthetic"], [false, null], [true, " "]]) {
    await assert.rejects(() => query(
      `INSERT INTO undertaking_version (kind, version_number, text_fa, text_en, effective_at, published_by, approval_reference, is_material, change_reason)
       VALUES ('platform_fee',90,'x','x',NOW(),'operator-1','approval-1',$1,$2)`, [material, reason]), /undertaking_version_declared_check/);
  }

  const contexts = new ParticipationContextService();
  type Told = { account_id: string; party_id: string; party_kind: string; undertaking_version: number; due_since: string };
  const told = async () => (await query<{ payload: Told }>(
    `SELECT payload FROM outbox_message WHERE event_type = $1 ORDER BY created_at, outbox_id`, [UNDERTAKING_DUE])).rows.map((r) => r.payload);
  const off = new UndertakingDueWorker(contexts);
  off.onApplicationBootstrap();
  await off.onModuleDestroy();
  assert.deepEqual([await told(), await count("undertaking_due_notice")], [[], 0], "the switch is closed");

  const { user: waiting, party: waitingParty } = await person("0099887766");
  const unproven = await account("iranian_individual");
  const { user: silent } = await person("0099887755");
  await query(`UPDATE mobile_contact SET access_verified_at = NULL WHERE user_account_id = $1`, [silent]);
  const first = await recordUndertakingsDue(contexts);
  const events = await told();
  assert.ok(first > 0 && events.length === first);
  const mine = events.find((e) => e.account_id === waiting)!;
  assert.deepEqual({ ...mine, due_since: "" }, { account_id: waiting, party_id: waitingParty, party_kind: "natural_person", undertaking_version: 3, due_since: "" });
  assert.equal(new Date(mine.due_since).toISOString(), mine.due_since);
  for (const id of [accepted, unproven, silent]) assert.ok(!events.some((e) => e.account_id === id), "has accepted, or cannot accept yet");
  assert.equal(await recordUndertakingsDue(contexts), 0, "told once");

  // A change that is not material: the acceptance stands and nobody is told again.
  const wording = await publish(4, "متن تازه با یک اصلاح نگارشی", "NOW()", false);
  const shown = await service.current(accepted);
  assert.equal(shown.undertaking?.versionId, wording);
  assert.ok(shown.acceptedAt);
  assert.deepEqual(await service.start(accepted, { versionId: wording, language: "fa" }), { alreadyAccepted: true, acceptedAt: shown.acceptedAt });
  assert.equal((await service.current(waiting)).acceptedAt, null);
  assert.equal(await recordUndertakingsDue(contexts), 0);

  // The number is verified later: the notice follows then, with the version in force.
  await query(`UPDATE mobile_contact SET access_verified_at = NOW() WHERE user_account_id = $1`, [silent]);
  assert.equal(await recordUndertakingsDue(contexts), 1);
  assert.deepEqual((await told()).filter((e) => e.account_id === silent).map((e) => e.undertaking_version), [4]);

  // A material change that was published for later counts from the version in force that contains it.
  await publish(5, "تغییر اساسی", "NOW() + INTERVAL '1 day'");
  assert.ok((await service.current(accepted)).acceptedAt, "not in force yet");
  await publish(6, "تغییر اساسی با اصلاح نگارشی", "NOW()", false);
  assert.equal((await service.current(accepted)).acceptedAt, null);
  assert.ok(await recordUndertakingsDue(contexts) > 0);
  assert.deepEqual((await told()).filter((e) => e.account_id === accepted).map((e) => e.undertaking_version), [6]);

  // The sender takes its own events only.
  const sentTypes: string[] = [];
  await publishPending(UNDERTAKING_DUE, { publish: async (e) => void sentTypes.push(e.event_type) });
  assert.deepEqual([...new Set(sentTypes)], [UNDERTAKING_DUE]);
  await assert.rejects(() => query(`DELETE FROM undertaking_due_notice`), /permanent/);
}

async function run() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required for undertaking.test.ts");
  await resetIdentitySchemaForTests();
  process.env.HAMSU_APP_ENV = "development";
  const sent: Array<Parameters<UndertakingCodeSender>[0]> = [];
  const answering = (outcome: OtpSendOutcome): UndertakingCodeSender => async (m) => { sent.push(m); return outcome; };
  const begin = async (user: string, versionId: string, language: "fa" | "en" = "fa") => {
    await passCooldown();
    const started = await service.start(user, { versionId, language });
    assert.ok(!started.alreadyAccepted);
    assert.equal(started.sendOutcome, "accepted");
    return { requestId: started.requestId, code: sent[sent.length - 1].code };
  };

  // Nothing is published: there is nothing to read or accept.
  const { user, party } = await person("0012345678");
  assert.deepEqual(await service.current(user), { undertaking: null, acceptedAt: null });
  assert.equal(await code(() => service.start(user, { versionId: uuidv4(), language: "fa" })), "UNDERTAKING_VERSION_CHANGED");

  // The stored hash is the hash of the text as it was published, whatever characters it has.
  const text = "متن آزمایشی \\ با\nدو خط و 'نشانه'";
  const first = await publish(1, text);
  const future = await publish(2, "نسخهٔ آینده", "NOW() + INTERVAL '1 day'");
  const sha = createHash("sha256").update(text, "utf8").digest("hex");
  const shown = await service.current(user);
  assert.deepEqual([shown.undertaking?.versionId, shown.undertaking?.text.fa, shown.acceptedAt], [first, text, null]);
  assert.equal(await code(() => service.start(user, { versionId: future, language: "fa" })), "UNDERTAKING_VERSION_CHANGED", "not in force yet");

  // Without an approved sender no code is made, and an undelivered one accepts nothing.
  assert.equal(await code(() => service.start(user, { versionId: first, language: "fa" })), "SMS_NOT_AVAILABLE");
  assert.equal(await count("auth_challenge"), 0);
  for (const outcome of ["refused", "unavailable"] as const) {
    await passCooldown();
    setUndertakingCodeSender(answering(outcome));
    assert.equal(await code(() => service.start(user, { versionId: first, language: "fa" })), "SMS_NOT_SENT", outcome);
  }
  assert.equal(await count("undertaking_acceptance_request"), 0);
  assert.equal(Number((await query<{ n: string }>(`SELECT count(*) AS n FROM auth_challenge WHERE status = 'open'`)).rows[0].n), 0, "a code that was not sent is closed");
  sent.length = 0;
  setUndertakingCodeSender(answering("accepted"));

  // Only a verified party with a verified number may accept.
  const unverified = await account("iranian_individual");
  assert.equal(await code(() => service.start(unverified, { versionId: first, language: "fa" })), "IDENTITY_NOT_VERIFIED");
  await query(`UPDATE mobile_contact SET access_verified_at = NULL WHERE user_account_id = $1`, [user]);
  assert.equal(await code(() => service.start(user, { versionId: first, language: "fa" })), "MOBILE_NOT_VERIFIED");
  await query(`UPDATE mobile_contact SET access_verified_at = NOW() WHERE user_account_id = $1`, [user]);
  assert.equal(sent.length, 0);

  // A wrong code counts and accepts nothing. The code belongs to this account and this purpose only.
  const mine = await begin(user, first);
  assert.equal(sent[0].mobileE164, "+989120000001");
  const wrong = mine.code === "123456" ? "654321" : "123456";
  assert.equal(await code(() => service.complete(user, { ...mine, code: wrong })), "VALIDATION");
  assert.equal(await code(() => service.complete(unverified, mine)), "VALIDATION", "another account cannot finish it");
  const challenge = (await query<{ id: string; tries: number }>(
    `SELECT challenge_id AS id, attempt_count AS tries FROM auth_challenge WHERE status = 'open'`)).rows[0];
  assert.equal(challenge.tries, 1);
  assert.equal(await code(() => otp.verifyOpenChallenge({ challengeId: challenge.id, expectedPurpose: "sms_access", code: mine.code })), "VALIDATION");
  assert.equal(await code(() => otp.resend(challenge.id)), "VALIDATION", "never sent again by e-mail");
  assert.equal(await count("undertaking_acceptance"), 0);

  // The number changed after the code was sent: the right code accepts nothing and is not used up.
  await query(`UPDATE mobile_contact SET e164_number = '+989120000099' WHERE user_account_id = $1`, [user]);
  assert.equal(await code(() => service.complete(user, mine)), "UNDERTAKING_SIGNER_CHANGED");
  assert.equal(await count("undertaking_acceptance"), 0);
  await query(`UPDATE mobile_contact SET e164_number = '+989120000001' WHERE user_account_id = $1`, [user]);

  // The right code: one acceptance with its evidence, and a repeated answer changes nothing.
  const done = await service.complete(user, mine);
  assert.deepEqual(await service.complete(user, mine), done);
  assert.equal((await service.current(user)).acceptedAt, done.acceptedAt);
  assert.deepEqual(await service.start(user, { versionId: first, language: "en" }), { alreadyAccepted: true, acceptedAt: done.acceptedAt });
  const evidence = (await query(
    `SELECT a.trading_party_id AS party, a.undertaking_version_id AS version, r.user_account_id AS account, r.representative_authority_id AS authority,
            r.language, r.text_sha256 AS sha, r.mobile_e164 AS mobile, c.purpose, c.status
     FROM undertaking_acceptance a JOIN undertaking_acceptance_request r USING (undertaking_acceptance_request_id)
     JOIN auth_challenge c USING (challenge_id)`)).rows;
  assert.deepEqual(evidence, [{
    party, version: first, account: user, authority: null, language: "fa", sha, mobile: "+989120000001", purpose: UNDERTAKING_PURPOSE, status: "consumed",
  }]);

  // A company is bound itself. A representative who was replaced meanwhile cannot finish for it.
  const former = await account("legal_entity_operator");
  const next = await account("legal_entity_operator");
  const { org, party: companyParty } = await company(former);
  assert.equal(await code(() => service.start(former, { versionId: first, language: "en" })), "REPRESENTATIVE_NOT_AUTHORIZED");
  await authorize(former, org);
  const unfinished = await begin(former, first, "en");
  await authorize(next, org);
  assert.equal(await code(() => service.complete(former, unfinished)), "REPRESENTATIVE_NOT_AUTHORIZED");
  await service.complete(next, await begin(next, first, "en"));
  const forCompany = (await query<{ id: string; authority: string }>(
    `SELECT r.user_account_id AS id, r.representative_authority_id AS authority FROM undertaking_acceptance a
     JOIN undertaking_acceptance_request r USING (undertaking_acceptance_request_id) WHERE a.trading_party_id = $1`, [companyParty])).rows;
  assert.equal(forCompany.length, 1);
  assert.ok(forCompany[0].id === next && forCompany[0].authority);
  // A later representative finds it accepted: the acceptance is the company's (TD-041).
  const third = await account("legal_entity_operator");
  await authorize(third, org);
  assert.ok((await service.current(third)).acceptedAt);

  // An unknown outcome is no failure: the message may have arrived, and its code is then good.
  const { user: unsure } = await person("0011223344");
  let arrived = { requestId: "", code: "" };
  for (const sender of [answering("unknown"), async (m) => { sent.push(m); throw new Error("no answer"); }] as UndertakingCodeSender[]) {
    await passCooldown();
    setUndertakingCodeSender(sender);
    const started = await service.start(unsure, { versionId: first, language: "fa" });
    assert.ok(!started.alreadyAccepted);
    assert.equal(started.sendOutcome, "unknown");
    const message: Parameters<UndertakingCodeSender>[0] = sent[sent.length - 1];
    const { rows } = await query<{ challenge: string }>(
      `SELECT challenge_id AS challenge FROM undertaking_acceptance_request WHERE undertaking_acceptance_request_id = $1`, [started.requestId]);
    assert.equal(message.messageKey, rows[0].challenge, "the challenge is the message key");
    arrived = { requestId: started.requestId, code: message.code };
  }
  assert.equal(new Set(sent.map((m) => m.messageKey)).size, sent.length, "a new key for every code");
  assert.ok((await service.complete(unsure, arrived)).acceptedAt);
  setUndertakingCodeSender(answering("accepted"));

  // A newer version in force: the old acceptance stays, an unfinished one is refused, the new text is asked for.
  const { user: late } = await person("0087654321");
  const overtaken = await begin(late, first);
  const second = await publish(3, "متن تازه");
  assert.equal(await code(() => service.complete(late, overtaken)), "UNDERTAKING_VERSION_CHANGED");
  assert.deepEqual([(await service.current(user)).undertaking?.versionId, (await service.current(user)).acceptedAt], [second, null]);
  const kept = await count("undertaking_acceptance");
  await service.complete(user, await begin(user, second));
  assert.equal(await count("undertaking_acceptance"), kept + 1);
  await changes(user);

  // On Stage, and where the environment has no name, only a listed test account accepts (D-362). Each step asks again.
  const { user: tester, party: testerParty } = await person("0076543210");
  const now = (await service.current(tester)).undertaking!.versionId;
  const begun = await begin(tester, now);
  const before = [sent.length, await count("undertaking_acceptance")];
  for (const name of ["stage", "", "Production", undefined]) {
    if (name === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = name;
    await passCooldown();
    assert.equal(await code(() => service.start(tester, { versionId: now, language: "fa" })), "SYNTHETIC_ACCOUNT_REQUIRED", name);
    assert.equal(await code(() => service.complete(tester, begun)), "SYNTHETIC_ACCOUNT_REQUIRED", name);
  }
  assert.deepEqual([sent.length, await count("undertaking_acceptance")], before, "nothing was sent or accepted");
  const list = () => query(
    `INSERT INTO synthetic_test_account (user_account_id, reason, added_by, ends_at) VALUES ($1,'Synthetic','sa',clock_timestamp() + INTERVAL '1 day')`, [tester]);
  await list();
  Object.assign(process.env, { HAMSU_APP_ENV: "stage", SYNTHETIC_PARTICIPATION_ENABLED: "false" });
  assert.equal(await code(() => service.start(tester, { versionId: now, language: "fa" })), "SYNTHETIC_ACCOUNT_REQUIRED", "the switch is off");
  process.env.SYNTHETIC_PARTICIPATION_ENABLED = "true";
  // No code goes to the number of a test account, in any environment. One that it already had is asked about its listing again.
  for (const name of ["stage", "development"]) {
    process.env.HAMSU_APP_ENV = name;
    await passCooldown();
    assert.equal(await code(() => service.start(tester, { versionId: now, language: "fa" })), "SMS_NOT_AVAILABLE", name);
  }
  assert.equal(sent.length, before[0]);
  process.env.HAMSU_APP_ENV = "stage";
  await query(`UPDATE synthetic_test_account SET ended_at = clock_timestamp(), ended_by = 'sa', end_reason = 'Synthetic' WHERE user_account_id = $1`, [tester]);
  assert.equal(await code(() => service.complete(tester, begun)), "SYNTHETIC_ACCOUNT_REQUIRED", "the entry ended after the start");
  await list();
  await service.complete(tester, begun);
  assert.equal((await query(`SELECT 1 FROM undertaking_acceptance WHERE trading_party_id = $1`, [testerParty])).rowCount, 1);
  process.env.HAMSU_APP_ENV = "development";
  delete process.env.SYNTHETIC_PARTICIPATION_ENABLED;

  // The database keeps every record as it was written.
  for (const table of ["undertaking_version", "undertaking_acceptance_request", "undertaking_acceptance"]) {
    await assert.rejects(() => query(`DELETE FROM ${table}`), /permanent/);
  }
  await assert.rejects(() => query(`UPDATE undertaking_version SET text_fa = 'x'`), /permanent/);
  await assert.rejects(() => query(`UPDATE undertaking_acceptance SET accepted_at = NOW()`), /permanent/);

  setUndertakingCodeSender(null);
  await closePool();
  console.log("undertaking.test.ts: ok");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
