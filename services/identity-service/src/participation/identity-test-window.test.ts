/** The window of one person's own identity check on Stage. Isolated database, nothing is sent to a provider. */
import "reflect-metadata";
import { strict as assert } from "assert";
import { HttpException, Module, ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { v4 as uuidv4 } from "uuid";
import { query, withTransaction } from "../db";
import { withProviderCall, type ProviderStep } from "../kyc/provider-call";
import { acceptTestTexts, publishTestTexts } from "../legal/legal-text.test-helper";
import { closePool, resetIdentitySchemaForTests } from "../otp/otp-test-harness";
import { endIdentityTest, identityTestOpen, identityTests, openIdentityTest, requireIdentityTestCode, requireIdentityTestSetting } from "./identity-test-window";
import { IdentityTestWindowController } from "./identity-test-window.controller";

const { adminRealm } = require("../../../../packages/shared/test/admin-tokens.cjs");
const CLIENT = "hamsu-admin-kyc-command";
const AUDIENCE = "hamsu-identity-kyc-command";
const code = (work: Promise<unknown>) => work.then(() => "ok", (err) => {
  if (!(err instanceof HttpException)) throw err;
  return (err.getResponse() as { code: string }).code;
});

async function account(category = "iranian_individual", mailbox = "person-", status = "active"): Promise<string> {
  const id = uuidv4();
  await query(
    `INSERT INTO user_account (user_account_id, account_category, email, registration_lifecycle, status, is_foreign, created_at, updated_at)
     VALUES ($1,$3,$2,'active_restricted',$4,FALSE,NOW(),NOW())`, [id, `${mailbox}${id}@example.test`, category, status]);
  return id;
}
const input = (userAccountId: string) => ({ userAccountId, hours: 2, costApproval: "Synthetic approval", reason: "Synthetic" });
const open = (userAccountId: string) => openIdentityTest("sa", input(userAccountId));
/** One question of a step; counts how often the provider would have been reached. */
let reached = 0;
const ask = (user: string, step: ProviderStep = "mobile_match", then: () => Promise<unknown> = async () => undefined) =>
  code(withProviderCall(user, step, async (asks) => { await asks(); reached++; await then(); }));
const attempts = async (user: string) => (await query(`SELECT 1 FROM provider_call_attempt WHERE user_account_id = $1`, [user])).rowCount;

@Module({ controllers: [IdentityTestWindowController] })
class OnlyIdentityTests {}

async function run() {
  // ---- the switch: Stage and the exact word, never beside open test accounts ----
  const on = { HAMSU_APP_ENV: "stage", IDENTITY_TEST_WINDOW_ENABLED: "true" };
  for (const [env, opened, starts] of [
    [{}, false, true], [{ HAMSU_APP_ENV: "stage" }, false, true], [{ ...on, IDENTITY_TEST_WINDOW_ENABLED: "false" }, false, true], [on, true, true],
    [{ ...on, SYNTHETIC_PARTICIPATION_ENABLED: "false" }, true, true], [{ ...on, SYNTHETIC_PARTICIPATION_ENABLED: "true" }, true, false],
    [{ ...on, HAMSU_APP_ENV: "production" }, false, false], [{ ...on, HAMSU_APP_ENV: "development" }, false, false],
    [{ IDENTITY_TEST_WINDOW_ENABLED: "true" }, false, false], [{ ...on, IDENTITY_TEST_WINDOW_ENABLED: "TRUE" }, false, false],
    [{ ...on, IDENTITY_TEST_WINDOW_ENABLED: "" }, false, false],
  ] as Array<[Record<string, string>, boolean, boolean]>) {
    assert.equal(identityTestOpen(env), opened, JSON.stringify(env));
    if (starts) requireIdentityTestSetting(env); else assert.throws(() => requireIdentityTestSetting(env), /IDENTITY_TEST_WINDOW_ENABLED/, JSON.stringify(env));
  }

  await resetIdentitySchemaForTests();
  const [person, other] = [await account(), await account()];

  // ---- without a window nothing is asked, whatever else is set; elsewhere the rule does not apply ----
  Object.assign(process.env, { HAMSU_APP_ENV: "stage", REGISTRATION_TEST_MAILBOXES: "tester@example.test" });
  assert.deepEqual([await ask(person), await code(open(person))], ["IDENTITY_TEST_CLOSED", "IDENTITY_TESTS_CLOSED"]);
  process.env.IDENTITY_TEST_WINDOW_ENABLED = "true";
  assert.equal(await ask(person), "IDENTITY_TEST_CLOSED");
  process.env.HAMSU_APP_ENV = "staging";
  assert.equal(await ask(person), "IDENTITY_TEST_CLOSED", "a name that is not known is no way around");
  process.env.HAMSU_APP_ENV = "stage";
  assert.deepEqual([reached, await attempts(person)], [0, 0], "a refusal leaves no trace");

  // ---- who gets one ----
  assert.equal(await code(open(uuidv4())), "ACCOUNT_NOT_FOUND");
  assert.equal(await code(open(await account("legal_entity_operator"))), "IDENTITY_TEST_REFUSED");
  assert.equal(await code(open(await account("non_iranian_individual"))), "IDENTITY_TEST_REFUSED");
  assert.equal(await code(open(await account("iranian_individual", "person-", "disabled"))), "ACCOUNT_NOT_ACTIVE");
  assert.equal(await code(open(await account("iranian_individual", "tester+"))), "IDENTITY_TEST_NO_SMS");
  delete process.env.REGISTRATION_TEST_MAILBOXES;
  assert.equal(await code(open(person)), "IDENTITY_TEST_NO_SMS", "without the list nobody can be told apart");
  process.env.REGISTRATION_TEST_MAILBOXES = "tester@example.test";
  const invented = await account();
  await query(
    `INSERT INTO synthetic_test_account (user_account_id, reason, added_by, added_at, ends_at)
     VALUES ($1,'Synthetic','sa', clock_timestamp() - INTERVAL '2 days', clock_timestamp() - INTERVAL '1 day')`, [invented]);
  assert.equal(await code(open(invented)), "IDENTITY_TEST_REFUSED", "also after its entry has ended");
  // An account of a test mailbox that is no longer on the list: registered with the test texts, so its person is invented.
  const earlier = await account();
  await publishTestTexts();
  await acceptTestTexts(earlier);
  assert.equal(await code(open(earlier)), "IDENTITY_TEST_REFUSED");
  for (const blank of [{ reason: " " }, { costApproval: " " }]) assert.equal(await code(openIdentityTest("sa", { ...input(person), ...blank })), "VALIDATION");

  // ---- three unused ones in 30 days for one account, however they ended ----
  const often = await account();
  for (const days of [31, 20, 10]) {
    await query(
      `INSERT INTO identity_test_window (user_account_id, reason, cost_approval, opened_by, opened_at, ends_at)
       SELECT $1,'Synthetic','Synthetic','sa', t.at, t.at + INTERVAL '1 hour' FROM (SELECT clock_timestamp() - make_interval(days => $2) AS at) t`, [often, days]);
  }
  await endIdentityTest("sa", (await open(often)).id, "Synthetic");
  assert.equal(await code(open(often)), "IDENTITY_TEST_LIMIT");

  // ---- one at a time on the whole server, also when two come at once ----
  const both = await Promise.all([code(open(person)), code(open(other))]);
  assert.deepEqual([...both].sort(), ["IDENTITY_TEST_RUNNING", "ok"]);
  const first = (await identityTests()).entries[0];
  await endIdentityTest("sa", first.id, "Synthetic");
  const window = await open(person);
  assert.deepEqual([window.current, window.asked, new Date(window.endsAt).getTime() - new Date(window.openedAt).getTime()], [true, [], 2 * 3_600_000]);

  // ---- each step once, for this account alone; an answer that is lost is used up, a service that is off is not ----
  reached = 0;
  assert.equal(await ask(other), "IDENTITY_TEST_CLOSED");
  assert.equal(await ask(person, "company_form"), "IDENTITY_TEST_CLOSED");
  const off = async () => { throw new HttpException({ code: "PROVIDER_NOT_ENABLED" }, 503); };
  assert.deepEqual([await ask(person, "mobile_match", off), await ask(person), await ask(person)], ["PROVIDER_NOT_ENABLED", "ok", "IDENTITY_TEST_USED"]);
  await assert.rejects(ask(person, "identity_video", async () => { throw new Error("lost"); }), /lost/);
  assert.equal(await ask(person, "identity_video"), "IDENTITY_TEST_USED", "nothing is asked again by itself or by the person");
  assert.equal(await ask(person, "identity_inquiry"), "ok");
  assert.equal(reached, 4);
  assert.deepEqual((await identityTests()).entries.find((row) => row.id === window.id)!.asked.map((row) => row.step), ["mobile_match", "identity_video", "identity_inquiry"]);

  // ---- two SMS codes, whatever became of them; another purpose, another account and a code of more than 30 days ago do not count ----
  const mayCode = (user: string) => code(withTransaction((client) => requireIdentityTestCode(client, user, "sms_access")));
  const stored = (user: string, purpose = "sms_access", ago = "0 seconds") => query(
    `INSERT INTO auth_challenge (challenge_id, purpose, user_account_id, code_hash, expires_at, created_at, status, attempt_count, send_count)
     VALUES ($1,$2,$3,'x', clock_timestamp(), clock_timestamp() - $4::interval, 'expired', 0, 1)`, [uuidv4(), purpose, user, ago]);
  await stored(person, "sms_access", "31 days");
  await stored(person, "login");
  await stored(other);
  await stored(person);
  assert.deepEqual([await mayCode(person), await mayCode(other)], ["ok", "IDENTITY_TEST_CLOSED"]);
  await stored(person);
  assert.equal(await mayCode(person), "IDENTITY_TEST_CODES_USED");
  process.env.HAMSU_APP_ENV = "development";
  assert.equal(await mayCode(person), "ok", "elsewhere the rule does not apply");
  process.env.HAMSU_APP_ENV = "stage";

  // ---- the switch and open test accounts close it at once; the end is final; after a question there is no further window ----
  process.env.IDENTITY_TEST_WINDOW_ENABLED = "false";
  assert.deepEqual([await ask(person, "identity_inquiry"), await mayCode(person)], ["IDENTITY_TEST_CLOSED", "IDENTITY_TEST_CLOSED"]);
  const ended = await endIdentityTest("sa", window.id, "Synthetic");
  assert.deepEqual([ended.current, ended.endedBy, ended.asked.length], [false, "sa", 3], "ending works with the switch off");
  // A question stamped after the end is still named in the record.
  process.env.HAMSU_APP_ENV = "development";
  assert.equal(await ask(person, "identity_inquiry"), "ok");
  process.env.HAMSU_APP_ENV = "stage";
  const askedIn = async (id: string) => (await identityTests()).entries.find((row) => row.id === id)!.asked.length;
  assert.equal(await askedIn(window.id), 4);
  process.env.IDENTITY_TEST_WINDOW_ENABLED = "true";
  assert.deepEqual([await code(endIdentityTest("sa", window.id, "Again")), await code(endIdentityTest("sa", uuidv4(), "None"))], ["IDENTITY_TEST_ENDED", "IDENTITY_TEST_NOT_FOUND"]);
  assert.deepEqual([await ask(person), await mayCode(person)], ["IDENTITY_TEST_CLOSED", "IDENTITY_TEST_CLOSED"]);
  assert.equal(await code(open(person)), "IDENTITY_TEST_ASKED");
  // An unused one may be opened again, and the codes of both are counted together.
  const fresh = await account();
  const unused = await open(fresh);
  await stored(fresh);
  await endIdentityTest("sa", unused.id, "Synthetic");
  const again = await open(fresh);
  assert.equal(await mayCode(fresh), "ok");
  await stored(fresh);
  assert.equal(await mayCode(fresh), "IDENTITY_TEST_CODES_USED");
  // With no code left the check could not be finished, so none is opened, although nothing was asked; one code left is enough.
  const codesUsed = await account();
  await stored(codesUsed);
  await stored(codesUsed, "sms_access", "31 days");
  await endIdentityTest("sa", again.id, "Synthetic");
  const oneLeft = await open(codesUsed);
  await endIdentityTest("sa", oneLeft.id, "Synthetic");
  await stored(codesUsed);
  assert.deepEqual([await code(open(codesUsed)), await attempts(codesUsed)], ["IDENTITY_TEST_ASKED", 0]);
  assert.equal(await code(open(fresh)), "IDENTITY_TEST_ASKED");
  const asking = await account();
  const spare = await open(asking);
  await endIdentityTest("sa", spare.id, "Synthetic");
  const last = await open(asking);
  process.env.SYNTHETIC_PARTICIPATION_ENABLED = "true";
  assert.equal(await ask(asking), "PROVIDER_CLOSED_FOR_TEST");
  delete process.env.SYNTHETIC_PARTICIPATION_ENABLED;
  assert.equal(await ask(asking), "ok");
  await endIdentityTest("sa", last.id, "Synthetic");
  assert.deepEqual([await askedIn(spare.id), await askedIn(last.id), await code(open(asking))], [0, 1, "IDENTITY_TEST_ASKED"]);
  // Two windows of one account: a question is named in the last one opened before it, and a step asked in the first is used up in the second.
  const twice = await account();
  for (const [opened, ends] of [["3 hours", "2 hours"], ["1 hour", "-1 hour"]]) {
    await query(
      `INSERT INTO identity_test_window (user_account_id, reason, cost_approval, opened_by, opened_at, ends_at)
       VALUES ($1,'Synthetic','Synthetic','sa', clock_timestamp() - $2::interval, clock_timestamp() - $3::interval)`, [twice, opened, ends]);
  }
  await query(
    `INSERT INTO provider_call_attempt (user_account_id, step, asked_at, finished_at)
     VALUES ($1,'mobile_match', clock_timestamp() - INTERVAL '119 minutes', clock_timestamp())`, [twice]);
  assert.equal(await ask(twice), "IDENTITY_TEST_USED");
  const twoWindows = (await identityTests()).entries.filter((row) => row.userAccountId === twice);
  assert.deepEqual(twoWindows.map((row) => [row.current, row.asked.length]), [[true, 0], [false, 1]]);
  await endIdentityTest("sa", twoWindows[0].id, "Synthetic");

  // ---- it ends by itself ----
  await query(
    `INSERT INTO identity_test_window (user_account_id, reason, cost_approval, opened_by, opened_at, ends_at)
     VALUES ($1,'Synthetic','Synthetic','sa', clock_timestamp() - INTERVAL '2 hours', clock_timestamp() - INTERVAL '1 hour')`, [other]);
  assert.equal(await ask(other), "IDENTITY_TEST_CLOSED");
  assert.equal(await code(open(other)), "ok", "an expired one does not stand in the way");

  // ---- the record ----
  await assert.rejects(query(
    `INSERT INTO identity_test_window (user_account_id, reason, cost_approval, opened_by, ends_at)
     VALUES ($1,'Synthetic','Synthetic','sa', clock_timestamp() + INTERVAL '25 hours')`, [other]), /check/);
  for (const change of ["ends_at = ends_at + INTERVAL '1 minute'", "cost_approval = 'x', ended_at = NOW(), ended_by = 'x', end_reason = 'x'", "ended_at = NULL, ended_by = NULL, end_reason = NULL"]) {
    await assert.rejects(query(`UPDATE identity_test_window SET ${change}`), /only ended/);
  }
  for (const change of ["DELETE FROM identity_test_window", "TRUNCATE identity_test_window"]) await assert.rejects(query(change), /permanent/);

  // ---- over HTTP: the Super Admin's own token only ----
  const realm = adminRealm({ audience: AUDIENCE, clientId: CLIENT });
  Object.assign(process.env, realm.environment, { KYC_COMMAND_CLIENT_ID: CLIENT, KYC_COMMAND_AUDIENCE: AUDIENCE });
  const app = await NestFactory.create(OnlyIdentityTests, { logger: false });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
  await app.listen(0, "127.0.0.1");
  try {
    const url = `${await app.getUrl()}/internal/identity/identity-tests`;
    const send = async (superAdmin: boolean, body?: unknown, path = "") => {
      const answer = await fetch(url + path, {
        method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined,
        headers: { ...realm.headers("kyc:decide", superAdmin ? { realm_access: { roles: ["super_admin"] } } : {}), ...(superAdmin ? { "x-admin-super-admin": "true" } : {}), ...(body ? { "content-type": "application/json" } : {}) },
      });
      return { status: answer.status, body: (await answer.json()) as any };
    };
    assert.deepEqual([(await send(false)).status, (await send(false, input(person))).status], [403, 403]);
    for (const wrong of [{ hours: 0 }, { hours: 25 }, { hours: 1.5 }, { userAccountId: "x" }, { reason: "" }, { costApproval: "" }, { costApproval: undefined }, { extra: 1 }]) {
      assert.equal((await send(true, { ...input(person), ...wrong })).status, 400, JSON.stringify(wrong));
    }
    assert.deepEqual([(await send(true, input(person))).status, (await send(true, input(person))).body.code], [409, "IDENTITY_TEST_RUNNING"]);
    const listed = await send(true);
    assert.deepEqual([listed.status, listed.body.open, listed.body.maxHours, listed.body.entries[0].userAccountId], [200, true, 24, other]);
    assert.equal((await send(true, { reason: "Done" }, `/${listed.body.entries[0].id}/end`)).body.current, false);
    assert.equal((await send(true, input(await account()))).body.current, true);
  } finally {
    await app.close();
  }
  console.log("identity test window tests passed");
}

run().then(closePool, async (err) => {
  console.error(err);
  await closePool();
  process.exit(1);
});
