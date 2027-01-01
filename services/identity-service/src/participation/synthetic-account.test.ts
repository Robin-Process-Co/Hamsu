/** Test accounts on Stage (D-299, D-362): the switch, the list and what stays closed. Isolated database, nothing is sent. */
import "reflect-metadata";
import { strict as assert } from "assert";
import { HttpException, Module, ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { v4 as uuidv4 } from "uuid";
import { query } from "../db";
import { withProviderCall } from "../kyc/provider-call";
import { closePool, resetIdentitySchemaForTests } from "../otp/otp-test-harness";
import { acceptTestTexts, publishTestTexts } from "../legal/legal-text.test-helper";
import { VerificationStatusService } from "../verification-status.service";
import { ParticipationContextService } from "./participation-context.service";
import { PartyDisclosureService } from "./party-disclosure";
import { SyntheticAccountController } from "./synthetic-account.controller";
import { addTestAccount, endTestAccount, isTestAccount, isTestParty, requireSyntheticSetting, syntheticParticipationOpen, testAccounts, testMark, verifyTestAccount } from "./synthetic-account";

const { adminRealm } = require("../../../../packages/shared/test/admin-tokens.cjs");
const CLIENT = "hamsu-admin-kyc-command";
const AUDIENCE = "hamsu-identity-kyc-command";
const CLOSED = ["ELIGIBILITY_CHECKS_INCOMPLETE", "PARTICIPATION_NOT_ACTIVATED"];
const contexts = new ParticipationContextService();
const code = (work: Promise<unknown>) => work.then(() => "ok", (err) => {
  if (!(err instanceof HttpException)) throw err;
  return (err.getResponse() as { code: string }).code;
});

async function account(category = "iranian_individual", mailbox = "tester+", withTestTexts = true): Promise<string> {
  const id = uuidv4();
  await query(
    `INSERT INTO user_account (user_account_id, account_category, email, registration_lifecycle, status, is_foreign, created_at, updated_at)
     VALUES ($1,$3,$2,'active_restricted','active',FALSE,NOW(),NOW())`, [id, `${mailbox}${id}@example.test`, category]);
  if (withTestTexts) await acceptTestTexts(id);
  return id;
}
/** What a really approved person has. */
async function verified(user: string): Promise<void> {
  const party = uuidv4();
  await query(`INSERT INTO trading_party (trading_party_id, party_type) VALUES ($1,'natural_person')`, [party]);
  await query(`UPDATE user_account SET trading_party_id = $2 WHERE user_account_id = $1`, [user, party]);
  await query(
    `INSERT INTO verification_case (verification_case_id, party_type, party_id, user_account_id, case_kind, status, created_at, updated_at)
     VALUES ($1,'natural_person',$2,$2,'iranian_individual_kyc','approved',NOW(),NOW())`, [uuidv4(), user]);
}
const add = (userAccountId: string, days = 5) => addTestAccount("sa", { userAccountId, days, reason: "Synthetic" });
const reasons = async (user: string) => (await contexts.forAccount(user)).participant.reasons;

@Module({ controllers: [SyntheticAccountController] })
class OnlyTestAccounts {}

async function run() {
  // ---- the switch: Stage and the exact word, everything else is closed or does not start ----
  for (const [env, open, starts] of [
    [{}, false, true], [{ HAMSU_APP_ENV: "stage" }, false, true],
    [{ HAMSU_APP_ENV: "production", SYNTHETIC_PARTICIPATION_ENABLED: "false" }, false, true],
    [{ HAMSU_APP_ENV: "stage", SYNTHETIC_PARTICIPATION_ENABLED: "true" }, true, true],
    [{ HAMSU_APP_ENV: "production", SYNTHETIC_PARTICIPATION_ENABLED: "true" }, false, false],
    [{ HAMSU_APP_ENV: "development", SYNTHETIC_PARTICIPATION_ENABLED: "true" }, false, false],
    [{ SYNTHETIC_PARTICIPATION_ENABLED: "true" }, false, false],
    [{ HAMSU_APP_ENV: "stage", SYNTHETIC_PARTICIPATION_ENABLED: "TRUE" }, false, false],
    [{ HAMSU_APP_ENV: "stage", SYNTHETIC_PARTICIPATION_ENABLED: "" }, false, false],
  ] as Array<[Record<string, string>, boolean, boolean]>) {
    assert.equal(syntheticParticipationOpen(env), open, JSON.stringify(env));
    if (starts) requireSyntheticSetting(env); else assert.throws(() => requireSyntheticSetting(env), /Stage only/, JSON.stringify(env));
  }

  await resetIdentitySchemaForTests();
  await publishTestTexts();
  const [test, plain] = [await account(), await account()];
  assert.equal(await code(add(test)), "TEST_ACCOUNTS_CLOSED");
  Object.assign(process.env, { HAMSU_APP_ENV: "stage", SYNTHETIC_PARTICIPATION_ENABLED: "true" });

  // ---- only a test mailbox of this server: nobody without the list, and nobody who registered with another address ----
  assert.equal(await code(add(test)), "TEST_ACCOUNT_REFUSED", "no mailbox is named");
  process.env.REGISTRATION_TEST_MAILBOXES = "tester@example.test";
  assert.equal(await code(add(await account("iranian_individual", "somebody-"))), "TEST_ACCOUNT_REFUSED");

  assert.equal(await code(add(await account("iranian_individual", "tester+", false))), "TEST_ACCOUNT_REFUSED", "not registered with the test texts");

  // ---- the list opens exactly the two reasons that everybody has ----
  const first = await add(test);
  assert.equal(await code(add(test)), "TEST_ACCOUNT_LISTED");
  assert.equal(await code(add(uuidv4())), "ACCOUNT_NOT_FOUND");
  const unverified = await contexts.forAccount(test);
  assert.deepEqual([unverified.syntheticTest, unverified.participant.allowed, unverified.participant.reasons],
    [true, false, ["IDENTITY_NOT_VERIFIED", "TRADING_PARTY_NOT_ESTABLISHED"]], "an account on the list is not verified by it");

  // ---- the test verification: no case, no identifier, no provider; only for a listed person, once ----
  const company = await account("legal_entity_operator");
  assert.equal(await code(verifyTestAccount("sa", (await add(company)).id, "Synthetic")), "TEST_VERIFICATION_PERSONS_ONLY");
  assert.equal(await code(verifyTestAccount("sa", uuidv4(), "Synthetic")), "TEST_ACCOUNT_NOT_FOUND");
  assert.equal(await code(verifyTestAccount("sa", first.id, " ")), "VALIDATION");
  assert.equal((await verifyTestAccount("sa", first.id, "Synthetic")).testVerifiedBy, "sa");
  assert.equal(await code(verifyTestAccount("sa", first.id, "Synthetic")), "TEST_ACCOUNT_VERIFIED");
  const party = (await contexts.forAccount(test)).partyId;
  assert.ok(party);
  assert.deepEqual([(await query(`SELECT 1 FROM verification_case WHERE user_account_id = $1`, [test])).rowCount,
    (await query(`SELECT 1 FROM trading_party_identifier WHERE trading_party_id = $1`, [party])).rowCount], [0, 0]);
  await verified(plain);
  // The fee-debt gate holds for a test account as well: nothing was compared yet.
  assert.deepEqual(await reasons(test), ["FEE_DEBT_UNKNOWN"]);
  await query(`UPDATE fee_debt_sync SET compared_at = NOW()`);
  const open = await contexts.forAccount(test);
  assert.deepEqual([open.syntheticTest, open.organizer, open.participant], [true, { allowed: true, reasons: [] }, { allowed: true, reasons: [] }]);
  const closed = await contexts.forAccount(plain);
  assert.deepEqual([closed.syntheticTest, closed.organizer.allowed, closed.participant.reasons], [false, false, CLOSED]);

  // The mark stands beside the real status, and the other side of a transaction gets it.
  const shown = await new VerificationStatusService().forUser(test);
  assert.deepEqual([shown?.syntheticTest?.current, typeof shown?.syntheticTest?.testVerifiedAt, shown?.verificationCases], [true, "string", []]);
  assert.equal((await new VerificationStatusService().forUser(plain))?.syntheticTest, null);
  await query(`UPDATE user_account SET first_name = 'Synthetic', last_name = 'Person' WHERE user_account_id = $1`, [test]);
  const asked_by = (await contexts.forAccount(plain)).partyId!;
  assert.equal((await new PartyDisclosureService().read(party!, { caller: "svc", askingPartyId: asked_by, opportunityId: uuidv4(), allocationId: uuidv4() })).synthetic_test, true);

  // The same question about a party: true for the listed person only.
  assert.deepEqual(await Promise.all([party!, party!.toUpperCase(), asked_by, uuidv4()].map(isTestParty)), [true, true, false, false]);

  // Every other reason still closes.
  await query(`UPDATE user_account SET status = 'disabled' WHERE user_account_id = $1`, [test]);
  assert.equal(await isTestParty(party!), false, "the holder is not active");
  assert.deepEqual(await reasons(test), ["ACCOUNT_NOT_ACTIVE"]);
  await query(`UPDATE user_account SET status = 'active' WHERE user_account_id = $1`, [test]);
  assert.deepEqual(await reasons(test), []);

  // Another server, or the switch off: closed at once, although the entry stands.
  for (const env of [{ HAMSU_APP_ENV: "production" }, { HAMSU_APP_ENV: "stage", SYNTHETIC_PARTICIPATION_ENABLED: "false" }]) {
    Object.assign(process.env, env);
    const now = await contexts.forAccount(test);
    assert.deepEqual([now.syntheticTest, now.participant], [false, { allowed: false, reasons: ["IDENTITY_NOT_VERIFIED", ...CLOSED] }], JSON.stringify(env));
    assert.equal(now.verified, false, "a test verification is worth nothing then");
    assert.equal(await isTestParty(party!), false, JSON.stringify(env));
    assert.equal((await testMark(test))?.current, false, "and the mark stays");
  }
  process.env.SYNTHETIC_PARTICIPATION_ENABLED = "true";

  // ---- an account that may belong to somebody is refused ----
  assert.equal(await code(add(plain)), "TEST_ACCOUNT_REFUSED");
  const asked = await account();
  assert.equal(await code(withProviderCall(asked, "mobile_match", async (asks) => asks())), "PROVIDER_CLOSED_FOR_TEST", "nobody is asked about meanwhile");
  assert.equal((await query(`SELECT 1 FROM provider_call_attempt WHERE user_account_id = $1`, [asked])).rowCount, 0);
  process.env.SYNTHETIC_PARTICIPATION_ENABLED = "false";
  assert.equal(await code(withProviderCall(asked, "mobile_match", async (asks) => asks())), "IDENTITY_TEST_CLOSED", "and afterwards not without a window");
  process.env.HAMSU_APP_ENV = "development";
  await withProviderCall(asked, "mobile_match", async (asks) => asks());
  process.env.HAMSU_APP_ENV = "stage";
  process.env.SYNTHETIC_PARTICIPATION_ENABLED = "true";
  assert.equal(await code(add(asked)), "TEST_ACCOUNT_REFUSED");

  // ---- no provider is asked about a test account, also after its entry has ended ----
  let reached = 0;
  const ask = () => code(withProviderCall(test, "identity_video", async (asks) => { reached++; await asks(); }));
  assert.equal(await ask(), "TEST_ACCOUNT_NOT_SENT");
  process.env.SYNTHETIC_PARTICIPATION_ENABLED = "false";
  assert.equal(await ask(), "TEST_ACCOUNT_NOT_SENT", "the switch does not matter for it");
  process.env.SYNTHETIC_PARTICIPATION_ENABLED = "true";
  assert.equal(await isTestParty(party!), true);
  await endTestAccount("sa", first.id, "Done");
  assert.equal(await isTestParty(party!), false, "it ends with the entry");
  assert.equal(await code(endTestAccount("sa", first.id, "Again")), "TEST_ACCOUNT_ENDED");
  assert.equal(await code(endTestAccount("sa", uuidv4(), "None")), "TEST_ACCOUNT_NOT_FOUND");
  assert.deepEqual([await ask(), reached, await isTestAccount(test), await isTestAccount(plain)], ["TEST_ACCOUNT_NOT_SENT", 0, true, false]);
  assert.equal((await query(`SELECT 1 FROM provider_call_attempt WHERE user_account_id = $1`, [test])).rowCount, 0);
  assert.deepEqual(await reasons(test), ["IDENTITY_NOT_VERIFIED", ...CLOSED], "an ended entry has no effect, and its test verification neither");
  const ended = (await testMark(test))!;
  assert.deepEqual([ended.current, new Date(ended.endsAt).getTime() <= Date.now()], [false, true], "it shows when it really ended");

  // ---- an entry ends by itself, and a known test account may be listed again ----
  await query(
    `INSERT INTO synthetic_test_account (user_account_id, reason, added_by, added_at, ends_at)
     VALUES ($1,'Synthetic','sa', clock_timestamp() - INTERVAL '2 days', clock_timestamp() - INTERVAL '1 day')`, [test]);
  assert.deepEqual(await reasons(test), ["IDENTITY_NOT_VERIFIED", ...CLOSED]);
  const again = await add(test, 30);
  assert.equal(again.current, true);
  assert.deepEqual(await reasons(test), ["IDENTITY_NOT_VERIFIED"], "each entry needs its own test verification");
  await verifyTestAccount("sa", again.id, "Synthetic");
  assert.deepEqual([await reasons(test), (await contexts.forAccount(test)).partyId], [[], party], "and the party stays the same");

  // ---- two at once ----
  const twice = await account();
  assert.deepEqual((await Promise.all([code(add(twice)), code(add(twice))])).sort(), ["TEST_ACCOUNT_LISTED", "ok"]);
  const { id: raced } = (await testAccounts()).entries.find((row) => row.userAccountId === twice)!;
  process.env.SYNTHETIC_PARTICIPATION_ENABLED = "false";
  assert.equal(await code(verifyTestAccount("sa", raced, "Synthetic")), "TEST_ACCOUNTS_CLOSED");
  process.env.SYNTHETIC_PARTICIPATION_ENABLED = "true";
  const [endedNow, verifiedNow] = await Promise.all([code(endTestAccount("sa", raced, "Done")), code(verifyTestAccount("sa", raced, "Synthetic"))]);
  assert.equal(endedNow, "ok");
  assert.ok(["ok", "TEST_ACCOUNT_ENDED"].includes(verifiedNow), verifiedNow);
  assert.deepEqual(await reasons(twice), ["IDENTITY_NOT_VERIFIED", ...(verifiedNow === "ok" ? [] : ["TRADING_PARTY_NOT_ESTABLISHED"]), ...CLOSED], "the end counts in either order");

  // ---- the record ----
  await assert.rejects(query(
    `INSERT INTO synthetic_test_account (user_account_id, reason, added_by, ends_at) VALUES ($1,'Synthetic','sa', clock_timestamp() + INTERVAL '31 days')`, [plain]), /check/);
  for (const change of ["UPDATE synthetic_test_account SET ends_at = ends_at - INTERVAL '1 hour'", "UPDATE synthetic_test_account SET test_verify_reason = 'x' WHERE test_verified_at IS NOT NULL", "UPDATE synthetic_test_account SET reason = 'x', ended_at = NOW(), ended_by = 'x', end_reason = 'x'"]) {
    await assert.rejects(query(change), /each once/);
  }
  for (const change of ["DELETE FROM synthetic_test_account", "TRUNCATE synthetic_test_account"]) await assert.rejects(query(change), /permanent/);
  const listed = await testAccounts();
  assert.deepEqual([listed.open, listed.entries.filter((row) => row.current).map((row) => row.userAccountId).sort()], [true, [test, company].sort()]);

  // ---- over HTTP: the Super Admin's own token only ----
  const realm = adminRealm({ audience: AUDIENCE, clientId: CLIENT });
  Object.assign(process.env, realm.environment, { KYC_COMMAND_CLIENT_ID: CLIENT, KYC_COMMAND_AUDIENCE: AUDIENCE });
  const app = await NestFactory.create(OnlyTestAccounts, { logger: false });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
  await app.listen(0, "127.0.0.1");
  try {
    const url = `${await app.getUrl()}/internal/identity/test-accounts`;
    const send = async (superAdmin: boolean, body?: unknown, path = "") => {
      const answer = await fetch(url + path, {
        method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined,
        headers: { ...realm.headers("kyc:decide", superAdmin ? { realm_access: { roles: ["super_admin"] } } : {}), ...(superAdmin ? { "x-admin-super-admin": "true" } : {}), ...(body ? { "content-type": "application/json" } : {}) },
      });
      return { status: answer.status, body: (await answer.json()) as any };
    };
    const another = { userAccountId: await account(), days: 3, reason: "Synthetic" };
    assert.deepEqual([(await send(false)).status, (await send(false, another)).status], [403, 403]);
    for (const wrong of [{ days: 0 }, { days: 31 }, { days: 1.5 }, { days: null }, { userAccountId: "x" }, { reason: "" }, { reason: "  " }, { extra: 1 }]) {
      assert.equal((await send(true, { ...another, ...wrong })).status, 400, JSON.stringify(wrong));
    }
    const added = await send(true, another);
    assert.deepEqual([added.status, added.body.userAccountId, added.body.current], [200, another.userAccountId, true]);
    assert.equal((await send(true)).body.entries[0].id, added.body.id);
    assert.equal((await send(true, { reason: "Done" }, `/${added.body.id}/end`)).body.current, false);
  } finally {
    await app.close();
  }
  console.log("synthetic account tests passed");
}

run().then(closePool, async (err) => {
  console.error(err);
  await closePool();
  process.exit(1);
});
