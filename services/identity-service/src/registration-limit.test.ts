/** Who may register on Stage (D-362). Isolated database, synthetic addresses, nothing is sent. */
import { strict as assert } from "assert";
import { HttpException } from "@nestjs/common";
import { query } from "./db";
import type { StartRegistrationDto } from "./dto/registration.dto";
import type { KeycloakService } from "./keycloak.service";
import { LegalTextController } from "./legal/legal.controller";
import { publishRegistrationTexts, publishTestTexts } from "./legal/legal-text.test-helper";
import type { OtpChallengeService } from "./otp/otp-challenge.service";
import { closePool, resetIdentitySchemaForTests, seedRegistrationRequest } from "./otp/otp-test-harness";
import { issueRegistrationContinuation } from "./registration-continuation";
import { mayRegister } from "./registration-limit";
import { RegistrationService } from "./registration.service";
import { SessionService } from "./session.service";
import type { UniquenessService } from "./uniqueness.service";

const stage = (list?: string) => ({ HAMSU_APP_ENV: "stage", NODE_ENV: "production", REGISTRATION_TEST_MAILBOXES: list });
const code = (work: Promise<unknown>) => work.then(() => "ok", (err) => {
  if (!(err instanceof HttpException)) return (err as Error).message;
  return (err.getResponse() as { code: string }).code;
});

async function run() {
  // ---- the rule ----
  for (const list of [undefined, "", " ", ",", "example.test", "@example.test", "*@example.test", "box"]) {
    assert.equal(mayRegister("box@example.test", stage(list)), false, `list: ${list}`);
  }
  const two = stage("Box@Example.test, other+1@example.test");
  for (const allowed of ["box@example.test", " BOX@example.test ", "box+1@example.test", "other+1@example.test"]) assert.equal(mayRegister(allowed, two), true, allowed);
  for (const refused of ["other@example.test", "other+2@example.test", "box1@example.test", "box@example.test.invalid", "box@sub.example.test", "x@y+box@example.test", "box+1+2@example.test", "box@example.test,a@b.test", ""]) {
    assert.equal(mayRegister(refused, two), false, refused);
  }
  for (const env of [{ HAMSU_APP_ENV: "production", NODE_ENV: "production" }, { HAMSU_APP_ENV: "development" }, {}]) {
    assert.equal(mayRegister("anybody@example.test", env), true, JSON.stringify(env));
  }
  for (const env of [{ NODE_ENV: "production" }, { HAMSU_APP_ENV: "" }, { HAMSU_APP_ENV: "Production" }, { HAMSU_APP_ENV: "staging" }]) {
    assert.equal(mayRegister("anybody@example.test", env), false, `unknown environment ${JSON.stringify(env)}`);
  }

  // ---- registration asks it first, and again before the account exists ----
  await resetIdentitySchemaForTests();
  const texts = await publishRegistrationTexts();
  const service = new RegistrationService(
    { assertRegistrationIdentifiersAvailable: async () => { throw new Error("looked up"); } } as unknown as UniquenessService,
    { isConfigured: () => false } as unknown as KeycloakService, new SessionService(), {} as OtpChallengeService);
  const start = (email: string, shown: object = texts) => code(service.start({ ...shown, email, category: "individual", individualOrigin: "iranian" } as unknown as StartRegistrationDto));
  const notice = async () => (await new LegalTextController().read({ kind: "terms" })).testRegistrationOnly;
  assert.equal(await notice(), false);
  Object.assign(process.env, { HAMSU_APP_ENV: "stage", REGISTRATION_TEST_MAILBOXES: "box@example.test" });
  assert.equal(await notice(), true, "the page says it before anything is typed");
  assert.equal(await start("anybody@example.test"), "REGISTRATION_TEST_ONLY");
  assert.equal(await start("box+1@example.test"), "LEGAL_TEXT_NOT_PUBLISHED", "the real texts do not count here");
  const testTexts = await publishTestTexts();
  assert.equal(await start("box+1@example.test"), "LEGAL_TEXT_CHANGED", "the same numbers of the real texts do not count for them");
  assert.equal(await start("box+1@example.test", testTexts), "looked up", "an allowed one goes on with the test texts");
  assert.equal((await query(`SELECT 1 FROM registration_request`)).rowCount, 0);

  const { registrationRequestId } = await seedRegistrationRequest("anybody");
  await query(`UPDATE registration_request SET email_verified_at = NOW(), payload = $2 WHERE registration_request_id = $1`, [registrationRequestId, JSON.stringify(texts)]);
  const continuationToken = await issueRegistrationContinuation(registrationRequestId);
  assert.equal(await code(service.setPassword({ registrationRequestId, password: "Valid1!x", continuationToken })), "REGISTRATION_TEST_ONLY");
  assert.equal((await query(`SELECT 1 FROM user_account`)).rowCount, 0);
  console.log("registration limit tests passed");
}

run().then(closePool, async (err) => {
  console.error(err);
  await closePool();
  process.exit(1);
});
