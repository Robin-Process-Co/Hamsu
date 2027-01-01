/** One question at a time and a limit per day, on an isolated database. Nothing is sent to a provider. */
import { strict as assert } from "assert";
import { HttpException } from "@nestjs/common";
import { v4 as uuidv4 } from "uuid";
import { query } from "../db";
import { closePool, resetIdentitySchemaForTests } from "../otp/otp-test-harness";
import { inClosedHours, providerCallsPerDay, withProviderCall, type ProviderStep } from "./provider-call";

const code = (work: Promise<unknown>) => work.then(() => "ok", (err) => (err instanceof HttpException ? (err.getResponse() as { code: string }).code : String(err)));

async function run() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required for provider-call.test.ts");
  // The start belongs to the closed hours and the end does not. Tehran is 3.5 hours ahead.
  for (const [utc, closed] of [["19:29", false], ["19:30", true], ["21:00", true], ["03:29", true], ["03:30", false]] as const) {
    assert.equal(inClosedHours(new Date(`2026-12-31T${utc}:00Z`)), closed, utc);
  }

  for (const [set, limit] of [[undefined, 10], ["", 10], ["3", 3], ["100", 100], ["0", 10], ["101", 10], ["-1", 10], ["2.5", 10], ["many", 10]] as const) {
    if (set === undefined) delete process.env.IDENTITY_PROVIDER_CALLS_PER_DAY; else process.env.IDENTITY_PROVIDER_CALLS_PER_DAY = set;
    assert.equal(providerCallsPerDay(), limit, String(set));
  }
  process.env.IDENTITY_PROVIDER_CALLS_PER_DAY = "4";

  await resetIdentitySchemaForTests();
  const account = async () => {
    const id = uuidv4();
    await query(
      `INSERT INTO user_account (user_account_id, account_category, email, email_verified_at, password_set_at, password_hash,
         registration_lifecycle, status, is_foreign, created_at, updated_at)
       VALUES ($1,'iranian_individual',$2,NOW(),NOW(),'x','active_restricted','active',FALSE,NOW(),NOW())`, [id, `${id}@example.test`]);
    return id;
  };
  const attempts = async (user: string) => (await query<{ asked: boolean; open: boolean }>(
    `SELECT asked_at IS NOT NULL AS asked, finished_at IS NULL AS open FROM provider_call_attempt WHERE user_account_id = $1 ORDER BY started_at`, [user])).rows;
  const ask = (user: string, step: ProviderStep = "mobile_match", then: () => Promise<unknown> = async () => undefined) =>
    withProviderCall(user, step, async (asks) => { await asks(); return then(); });

  // While one runs, the same step of the same account waits for nobody and is refused; others are not concerned.
  const user = await account();
  const other = await account();
  let during: string[] = [];
  assert.equal(await ask(user, "mobile_match", async () => {
    during = [await code(ask(user)), await code(ask(user, "company_form")), await code(ask(other))];
    return "answer";
  }), "answer");
  assert.deepEqual(during, ["SUBMISSION_IN_PROGRESS", "ok", "ok"]);
  assert.deepEqual((await Promise.all([1, 2, 3].map(() => code(ask(other, "identity_video", () => new Promise((done) => setTimeout(done, 300))))))).sort(),
    ["SUBMISSION_IN_PROGRESS", "SUBMISSION_IN_PROGRESS", "ok"]);

  // What asked nothing does not count: a refusal before the question, and a service that is switched off.
  const quiet = await account();
  assert.equal(await withProviderCall(quiet, "company_form", async () => "nothing to ask"), "nothing to ask");
  assert.equal(await code(ask(quiet, "company_form", async () => { throw new HttpException({ code: "PROVIDER_NOT_ENABLED" }, 503); })), "PROVIDER_NOT_ENABLED");
  assert.equal(await code(ask(quiet, "identity_inquiry", async () => { throw new HttpException({ code: "IDENTITY_INQUIRY_NOT_POSSIBLE" }, 409); })), "IDENTITY_INQUIRY_NOT_POSSIBLE");
  assert.deepEqual(await attempts(quiet), []);

  // A failure after the question counts: the provider may have charged it. The step is free again.
  for (let i = 0; i < providerCallsPerDay(); i += 1) assert.equal(await code(ask(quiet, "company_form", async () => { throw new Error("lost"); })), "Error: lost");
  let reached = false;
  assert.equal(await code(ask(quiet, "company_form", async () => { reached = true; })), "TOO_MANY_ATTEMPTS");
  assert.equal(reached, false, "nothing is asked over the limit");
  assert.equal((await attempts(quiet)).length, providerCallsPerDay());
  assert.equal(await code(ask(quiet, "identity_video")), "ok", "each step has its own limit");
  await query(`UPDATE provider_call_attempt SET asked_at = asked_at - INTERVAL '25 hours' WHERE user_account_id = $1`, [quiet]);
  assert.equal(await code(ask(quiet, "company_form")), "ok");

  // A process that ended in the middle blocks the step for a few minutes only, and its question counts.
  const left = await account();
  const abandon = (age: string) => query(
    `INSERT INTO provider_call_attempt (user_account_id, step, started_at, asked_at) VALUES ($1, 'identity_video', NOW() - $2::interval, NOW() - $2::interval)`, [left, age]);
  await abandon("4 minutes");
  assert.equal(await code(ask(left, "identity_video")), "SUBMISSION_IN_PROGRESS");
  await query(`UPDATE provider_call_attempt SET started_at = started_at - INTERVAL '2 minutes' WHERE user_account_id = $1`, [left]);
  assert.equal(await code(ask(left, "identity_video")), "ok");
  assert.deepEqual(await attempts(left), [{ asked: true, open: false }, { asked: true, open: false }]);

  // An attempt that was closed as abandoned before its question does not ask any more.
  const slow = await account();
  reached = false;
  assert.equal(await code(withProviderCall(slow, "mobile_match", async (asks) => {
    await query(`UPDATE provider_call_attempt SET finished_at = NOW() WHERE user_account_id = $1`, [slow]);
    await asks();
    reached = true;
  })), "SUBMISSION_IN_PROGRESS");
  assert.deepEqual([reached, await attempts(slow)], [false, []]);
}

run().then(() => console.log("provider-call.test.ts OK")).catch((err) => { console.error(err); process.exitCode = 1; }).finally(() => closePool());
