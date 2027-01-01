// Run by service-identity.integration.sh. Both real sides of the access-code send and of the code that confirms a result (D-291): the compiled client of
// identity-service, the compiled notification-service with its database, and tokens of a real Keycloak.
// Only the SMS provider is replaced. Synthetic number and code; nothing leaves the job.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const path = require("node:path");
const { after, before, test } = require("node:test");

const root = path.join(__dirname, "../..");
const service = path.join(root, "services/notification-service");
const from = createRequire(path.join(service, "package.json"));
const realm = `${process.env.SID_BASE}/realms/hamsu-services`;
const secretFile = (name) => path.join(process.env.SID_WORK, `${name}.secret`);
const CODE = "482913";
const MOBILE = "+989120000417";

Object.assign(process.env, {
  NOTIFICATION_ACCESS_CODE_SMS_ENABLED: "true",
  NOTIFICATION_ACCESS_CODE_OIDC_ISSUER: realm,
  NOTIFICATION_ACCESS_CODE_JWKS_URL: `${realm}/protocol/openid-connect/certs`,
  NOTIFICATION_ACCESS_CODE_AUDIENCE: "hamsu-notification-sms",
  NOTIFICATION_ACCESS_CODE_CLIENTS: "svc-identity-service",
  ACCESS_CODE_SMS_ENABLED: "true",
  SERVICE_TOKEN_URL: `${realm}/protocol/openid-connect/token`,
  SERVICE_CLIENT_ID: "svc-identity-service",
  SERVICE_CLIENT_SECRET_FILE: secretFile("identity"),
});
const { setAccessCodeProvider } = require(path.join(service, "dist/delivery/access-code.js"));
const { query, closePool } = require(path.join(service, "dist/infra/db.js"));
const { sendAccessCode, sendResultConfirmationCode } = require(path.join(root, "services/identity-service/dist/sms/access-code-sms.js"));

let app;
let given;
const messages = [];
const written = [];
const streams = [process.stdout, process.stderr].map((stream) => [stream, stream.write]);

before(async () => {
  for (const [stream, write] of streams) {
    stream.write = function (chunk, ...rest) { written.push(String(chunk)); return write.call(stream, chunk, ...rest); };
  }
  const { NestFactory } = from("@nestjs/core");
  const { ServiceErrorFilter } = from("@hamsu/shared");
  app = await NestFactory.create(require(path.join(service, "dist/app.module.js")).AppModule, { logger: ["error", "warn"] });
  app.useGlobalFilters(new ServiceErrorFilter("notification-service", app.getHttpAdapter()));
  await app.listen(0, "127.0.0.1");
  process.env.NOTIFICATION_INTERNAL_URL = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  await query("UPDATE sms_provider SET sender = '3000000000' WHERE provider_key = 'magfa'");
  setAccessCodeProvider({ name: "magfa", enabled: () => true, send: async (message) => { messages.push(message); return given; } });
});
after(async () => {
  setAccessCodeProvider(null);
  await app?.close();
  await closePool();
  for (const [stream, write] of streams) stream.write = write;
});

const send = (messageKey = randomUUID()) => sendAccessCode({ messageKey, mobileE164: MOBILE, code: CODE });
const confirm = (messageKey = randomUUID()) => sendResultConfirmationCode({ messageKey, mobileE164: MOBILE, code: CODE });
async function token(name, scope) {
  const res = await fetch(process.env.SERVICE_TOKEN_URL, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: `svc-${name}-service`, client_secret: readFileSync(secretFile(name), "utf8").trim(), scope }),
  });
  const value = (await res.json()).access_token;
  assert.ok(value, `${name} has a token for ${scope}`);
  return value;
}
const post = (route, authorization, messageKey = randomUUID()) => fetch(`${process.env.NOTIFICATION_INTERNAL_URL}/internal/v1/sms/${route}`, {
  method: "POST",
  headers: { "content-type": "application/json", ...(authorization ? { authorization } : {}) },
  body: JSON.stringify({ message_key: messageKey, recipient: "09120000417", code: CODE }),
});
const stored = async (key) => (await query("SELECT outcome FROM sms_access_code_send WHERE message_key = $1", [key]))[0]?.outcome;

test("the outcome of the provider reaches identity-service, and a repeated key sends nothing", async () => {
  for (const [result, outcome] of [
    [{ outcome: "accepted", providerMessageId: "1" }, "accepted"],
    [{ outcome: "refused", errorCode: "SYNTHETIC" }, "refused"],
    [{ outcome: "unknown", errorCode: "SYNTHETIC" }, "unknown"],
  ]) {
    given = result;
    const key = randomUUID();
    const sentBefore = messages.length;
    assert.equal(await send(key), outcome);
    assert.equal(await stored(key), outcome);
    assert.equal(await send(key), outcome, "the repeated request gets the stored answer");
    assert.equal(messages.length, sentBefore + 1, `${outcome}: sent once`);
    const message = messages.at(-1);
    assert.equal(message.to, MOBILE);
    assert.ok(message.text.includes(CODE));
  }
});

test("switched off in notification-service: nothing is sent or recorded, and it is not called unknown", async () => {
  const sentBefore = messages.length;
  const key = randomUUID();
  delete process.env.NOTIFICATION_ACCESS_CODE_SMS_ENABLED;
  try {
    assert.equal(await send(key), "unavailable");
  } finally {
    process.env.NOTIFICATION_ACCESS_CODE_SMS_ENABLED = "true";
  }
  assert.equal(messages.length, sentBefore);
  assert.equal(await stored(key), undefined);
});

test("caller settings missing in notification-service: not sent, and said so", async () => {
  const clients = process.env.NOTIFICATION_ACCESS_CODE_CLIENTS;
  process.env.NOTIFICATION_ACCESS_CODE_CLIENTS = "";
  try {
    const sentBefore = messages.length;
    assert.equal(await send(), "unavailable");
    assert.equal(messages.length, sentBefore);
  } finally {
    process.env.NOTIFICATION_ACCESS_CODE_CLIENTS = clients;
  }
});

test("the code that confirms a result needs both of its switches and an approved text of its own", async () => {
  const sentBefore = messages.length;
  const key = randomUUID();
  given = { outcome: "accepted", providerMessageId: "2" };
  // The access code is open on both sides all the time, and opens nothing here.
  assert.equal(await confirm(key), "unavailable", "closed in identity-service");
  process.env.RESULT_CONFIRMATION_SMS_ENABLED = "true";
  try {
    assert.equal(await confirm(key), "unavailable", "closed in notification-service");
    process.env.NOTIFICATION_RESULT_CONFIRMATION_SMS_ENABLED = "true";
    const reason = async () => (await (await post("result-confirmation-code", `Bearer ${await token("identity", "hamsu-notification-sms")}`)).json()).errorCode;
    assert.equal(await reason(), "SMS_TEXT_NOT_APPROVED", "the text of the migration is a draft");
    assert.equal(await confirm(key), "unavailable");
    assert.deepEqual([messages.length, await stored(key)], [sentBefore, undefined], "nothing was sent or recorded");

    await query(`UPDATE notification_template SET status = 'active', body = 'synthetic result {{code}}', published_by = gen_random_uuid(), published_at = now()
                  WHERE template_key = 'confirmation.code' AND channel = 'sms' AND locale = 'fa-IR' AND status = 'draft'`);
    assert.equal(await confirm(key), "accepted", "the same key can be used once the text is approved");
    assert.equal(await confirm(key), "accepted");
    assert.equal(messages.length, sentBefore + 1, "sent once");
    assert.deepEqual([messages.at(-1).to, messages.at(-1).text], [MOBILE, `synthetic result ${CODE}`]);
    assert.equal(await send(key), "unavailable", "one key never stands for two kinds of message");
    assert.equal(messages.length, sentBefore + 1);
    for (const outcome of ["refused", "unknown"]) {
      given = { outcome, errorCode: "SYNTHETIC" };
      assert.equal(await confirm(), outcome);
    }
  } finally {
    delete process.env.RESULT_CONFIRMATION_SMS_ENABLED;
    delete process.env.NOTIFICATION_RESULT_CONFIRMATION_SMS_ENABLED;
  }
});

test("another service, a token for another API and no token are refused", async () => {
  const sentBefore = messages.length;
  for (const authorization of [
    undefined,
    `Bearer ${await token("opportunity", "hamsu-config-read")}`,
    `Bearer ${await token("identity", "openid")}`,
  ]) {
    for (const route of ["access-code", "result-confirmation-code"]) {
      const { status } = await post(route, authorization);
      assert.ok([401, 403].includes(status), `${route}: status ${status}`);
    }
  }
  assert.equal(messages.length, sentBefore);
});

test("neither the number nor the code is stored or logged", async () => {
  const rows = JSON.stringify(await query("SELECT * FROM sms_access_code_send"));
  const log = written.join("");
  for (const event of ["access_code_sms", "result_confirmation_code_sms"]) assert.ok(log.includes(event), "the log was captured");
  for (const needle of [CODE, "9120000417"]) {
    assert.equal(rows.includes(needle), false, "stored");
    assert.equal(log.includes(needle), false, "logged");
  }
});
