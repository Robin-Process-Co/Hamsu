/** The contact of one account over real HTTP on an isolated database. Synthetic records only. */
import "reflect-metadata";
import { strict as assert } from "assert";
import { createSign, generateKeyPairSync } from "crypto";
import { createServer } from "http";
import type { AddressInfo } from "net";
import { Module, ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { v4 as uuidv4 } from "uuid";
import { query } from "../db";
import { closePool, resetIdentitySchemaForTests } from "../otp/otp-test-harness";
import { AccountContactController } from "./account-contact.controller";

const ISSUER = "http://issuer.test/realms/hamsu-services";
const AUDIENCE = "hamsu-account-contact-read";
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
function bearer(claims: Record<string, unknown> = {}): string {
  const body = `${b64({ alg: "RS256", kid: "k1" })}.${b64({
    iss: ISSUER, aud: AUDIENCE, azp: "svc-notification-service", exp: Math.floor(Date.now() / 1000) + 60, ...claims,
  })}`;
  return `Bearer ${body}.${createSign("RSA-SHA256").update(body).sign(privateKey).toString("base64url")}`;
}

@Module({ controllers: [AccountContactController] })
class RoutesModule {}

const EMAIL = "contact-synthetic@example.test";
const MOBILE = "+989120000001";

async function run() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required for account-contact.test.ts");
  await resetIdentitySchemaForTests();
  const account = uuidv4();
  await query(
    `INSERT INTO user_account (user_account_id, account_category, email, email_verified_at, password_set_at, password_hash,
       registration_lifecycle, status, is_foreign, created_at, updated_at)
     VALUES ($1,'iranian_individual',$2,NOW(),NOW(),'x','active','active',FALSE,NOW(),NOW())`, [account, EMAIL]);
  await query(
    `INSERT INTO mobile_contact (mobile_contact_id, user_account_id, e164_number, country_code, is_primary, recorded_at, access_verified_at)
     VALUES ($1,$2,$3,'IR',TRUE,NOW(),NULL)`, [uuidv4(), account, MOBILE]);

  const keys = createServer((_req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1", use: "sig" }] }));
  });
  await new Promise<void>((done) => keys.listen(0, "127.0.0.1", done));
  Object.assign(process.env, {
    HAMSU_APP_ENV: "development", REGISTRATION_TEST_MAILBOXES: "",
    PARTICIPATION_OIDC_ISSUER: ISSUER, PARTICIPATION_JWKS_URL: `http://127.0.0.1:${(keys.address() as AddressInfo).port}/certs`,
    ACCOUNT_CONTACT_AUDIENCE: AUDIENCE, ACCOUNT_CONTACT_CLIENTS: "svc-notification-service",
  });
  const app = await NestFactory.create(RoutesModule, { logger: false });
  // As in main.ts.
  app.useGlobalPipes(new ValidationPipe({
    whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true },
  }));
  await app.listen(0, "127.0.0.1");
  const url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/internal/v1/accounts/contact`;
  const post = async (body: unknown, authorization: string | undefined = bearer()) => {
    const res = await fetch(url, {
      method: "POST", headers: { "content-type": "application/json", ...(authorization ? { authorization } : {}) }, body: JSON.stringify(body),
    });
    return { status: res.status, cache: res.headers.get("cache-control"), body: await res.json() as Record<string, unknown> };
  };

  const logged: string[] = [];
  const originals = { log: console.log, info: console.info, error: console.error, warn: console.warn };
  for (const name of ["log", "info", "error", "warn"] as const) console[name] = (...parts: unknown[]) => void logged.push(parts.map(String).join(" "));
  const email = { accountId: account, channel: "email", purpose: "identity.undertaking-due" };
  const sms = { ...email, channel: "sms" };
  try {
    for (const [authorization, status] of [
      ["", 401], [bearer({ aud: "hamsu-party-recipients-read" }), 401], [bearer({ exp: 1 }), 401],
      [bearer({ azp: "svc-opportunity-service" }), 403], [bearer({ azp: "svc-identity-service" }), 403],
    ] as const) assert.equal((await post(email, authorization)).status, status);
    for (const wrong of [
      { ...email, accountId: "1" }, { ...email, accountId: [account, uuidv4()] }, { ...email, channel: "push" }, { ...email, channel: undefined },
      { ...email, purpose: undefined }, { ...email, purpose: "" }, { ...email, purpose: "Free text" }, { ...email, purpose: "a..b" },
      { ...email, purpose: "a".repeat(101) }, { ...email, extra: "x" },
    ]) assert.equal((await post(wrong)).status, 400, JSON.stringify(wrong));

    // The asked channel only, and an unverified number is not given out.
    const answer = await post(email);
    assert.deepEqual([answer.status, answer.cache, answer.body], [200, "no-store", { channel: "email", verified: true, address: EMAIL, emailAllowed: true, testAccount: false }]);
    assert.deepEqual((await post(sms)).body, { channel: "sms", verified: false, address: null, smsAllowed: true });
    await query(`UPDATE mobile_contact SET access_verified_at = NOW() WHERE user_account_id = $1`, [account]);
    assert.deepEqual((await post(sms)).body, { channel: "sms", verified: true, address: MOBILE, smsAllowed: true });
    // On Stage no SMS goes to an account of a test mailbox, and to nobody while the list is empty.
    process.env.HAMSU_APP_ENV = "stage";
    for (const [list, allowed] of [["", false], [",", false], ["no-address", false], [EMAIL, false], ["another@example.test", true]] as const) {
      process.env.REGISTRATION_TEST_MAILBOXES = list;
      assert.equal((await post(sms)).body.smsAllowed, allowed, list);
    }
    // E-mail: a test mailbox may get it and is named as one; without the list nobody gets any.
    const mail = async () => { const { body } = await post(email); return [body.emailAllowed, body.testAccount]; };
    for (const [list, expected] of [["", [false, true]], [",", [false, true]], [EMAIL, [true, true]], ["another@example.test", [true, false]]] as const) {
      process.env.REGISTRATION_TEST_MAILBOXES = list;
      assert.deepEqual(await mail(), expected, list);
    }
    process.env.HAMSU_APP_ENV = "development";
    await query(`UPDATE user_account SET email_verified_at = NULL WHERE user_account_id = $1`, [account]);
    assert.deepEqual((await post(email)).body, { channel: "email", verified: false, address: null, emailAllowed: true, testAccount: false });
    // An account that was ever listed: no e-mail at an address that is no test mailbox, here or on Stage.
    await query(`UPDATE user_account SET email_verified_at = NOW() WHERE user_account_id = $1`, [account]);
    await query(
      `INSERT INTO synthetic_test_account (user_account_id, reason, added_by, ends_at) VALUES ($1,'Synthetic','sa',clock_timestamp() + INTERVAL '1 day')`,
      [account]);
    assert.deepEqual(await mail(), [false, true]);
    process.env.HAMSU_APP_ENV = "stage";
    assert.deepEqual(await mail(), [false, true]);
    process.env.REGISTRATION_TEST_MAILBOXES = EMAIL;
    assert.deepEqual(await mail(), [true, true]);
    await query(`UPDATE user_account SET email_verified_at = NULL WHERE user_account_id = $1`, [account]);
    assert.deepEqual(await mail(), [false, true], "no verified address");
    process.env.HAMSU_APP_ENV = "development";

    // Unknown and closed: one answer.
    const unknown = await post({ ...email, accountId: uuidv4() });
    assert.deepEqual([unknown.status, unknown.body.code], [404, "ACCOUNT_NOT_AVAILABLE"]);
    for (const change of [`status = 'disabled'`, `status = 'active', registration_lifecycle = 'deactivated_incomplete'`]) {
      await query(`UPDATE user_account SET ${change} WHERE user_account_id = $1`, [account]);
      assert.deepEqual((await post(sms)).body, unknown.body);
    }
    delete process.env.ACCOUNT_CONTACT_CLIENTS;
    assert.equal((await post(email)).status, 503, "closed without its settings");
  } finally {
    Object.assign(console, originals);
    await app.close();
    keys.close();
    keys.closeAllConnections();
  }
  const reads = logged.filter((line) => line.includes("account_contact_read"));
  assert.ok(reads.length >= 7 && reads.every((line) => line.includes("identity.undertaking-due") && line.includes("svc-notification-service")));
  assert.ok(!logged.some((line) => line.includes(EMAIL) || line.includes(MOBILE)), "no address in the log");
  await closePool();
  console.log("account-contact.test.ts: ok");
}

run().catch(async (err) => {
  console.error(err);
  await closePool().catch(() => undefined);
  process.exit(1);
});
