/**
 * The access-code and undertaking-code calls against a local stand-in of Keycloak and notification-service.
 * Synthetic number, code and secret; nothing leaves this machine.
 */
import { strict as assert } from "assert";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { createServer, type IncomingMessage, type ServerResponse } from "http";
import type { AddressInfo } from "net";
import { tmpdir } from "os";
import { join } from "path";
import {
  accessCodeSmsReady, resultConfirmationSmsReady, sendAccessCode, sendResultConfirmationCode, sendUndertakingCode, undertakingCodeSmsReady,
} from "./access-code-sms";

const CODE = "482913";
const INPUT = { messageKey: "0b6f2c1e-0000-4000-8000-000000000001", mobileE164: "+989121234567", code: CODE };

async function run() {
  const dir = mkdtempSync(join(tmpdir(), "access-code-"));
  const secretFile = join(dir, "client_secret");
  writeFileSync(secretFile, "synthetic-client-secret\n");

  let tokenStatus = 200;
  let route = "/internal/v1/sms/access-code";
  let tokenRequests: string[] = [];
  let sends: Array<{ authorization: string | undefined; body: Record<string, unknown> }> = [];
  let answer: (res: ServerResponse) => void = () => undefined;
  const reply = (status: number, body: unknown) => (res: ServerResponse) => {
    res.writeHead(status, { "content-type": "application/json" }).end(typeof body === "string" ? body : JSON.stringify(body));
  };
  const server = createServer(async (req: IncomingMessage, res) => {
    let text = "";
    for await (const chunk of req) text += String(chunk);
    if (req.url === "/token") {
      tokenRequests.push(text);
      return reply(tokenStatus, { access_token: `token-${tokenRequests.length}`, expires_in: 300 })(res);
    }
    assert.equal(req.url, route);
    sends.push({ authorization: req.headers.authorization, body: JSON.parse(text) as Record<string, unknown> });
    answer(res);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const logged: string[] = [];
  const log = console.log;
  console.log = (...args: unknown[]) => void logged.push(args.map(String).join(" "));
  try {
    // Closed by default, and while any setting is missing: no call at all.
    const complete = {
      ACCESS_CODE_SMS_ENABLED: "true", NOTIFICATION_INTERNAL_URL: base, SERVICE_TOKEN_URL: `${base}/token`,
      SERVICE_CLIENT_ID: "svc-identity-service", SERVICE_CLIENT_SECRET_FILE: secretFile,
    };
    for (const name of Object.keys(complete)) {
      Object.assign(process.env, complete);
      delete process.env[name];
      assert.equal(accessCodeSmsReady(), false, `${name} missing`);
      assert.equal(await sendAccessCode(INPUT), "unavailable");
    }
    Object.assign(process.env, complete, { ACCESS_CODE_SMS_ENABLED: "TRUE" });
    assert.equal(accessCodeSmsReady(), false);
    Object.assign(process.env, complete, { SERVICE_CLIENT_SECRET_FILE: join(dir, "absent") });
    assert.equal(accessCodeSmsReady(), false);
    assert.deepEqual([tokenRequests.length, sends.length], [0, 0]);
    Object.assign(process.env, complete);
    assert.equal(accessCodeSmsReady(), true);

    // No token: nothing was sent.
    tokenStatus = 503;
    assert.equal(await sendAccessCode(INPUT), "unavailable");
    assert.equal(sends.length, 0);
    tokenStatus = 200;
    tokenRequests = [];

    for (const outcome of ["accepted", "refused", "unavailable", "unknown"]) {
      answer = reply(200, { outcome });
      assert.equal(await sendAccessCode(INPUT), outcome);
    }
    assert.equal(tokenRequests.length, 1, "the token is reused while it is valid");
    assert.match(tokenRequests[0], /scope=hamsu-notification-sms/);
    assert.deepEqual(sends[0], { authorization: "Bearer token-1", body: { message_key: INPUT.messageKey, recipient: "09121234567", code: CODE } });

    // Not an Iranian mobile: refused here.
    sends = [];
    assert.equal(await sendAccessCode({ ...INPUT, mobileE164: "+4915112345678" }), "refused");
    assert.equal(sends.length, 0);

    // Answers that do not say what happened are never read as "not sent", and nothing is tried twice.
    for (const [name, given, expected] of [
      ["server error", reply(500, { outcome: "refused" }), "unknown"],
      ["unavailable server", reply(503, ""), "unknown"],
      ["unreadable answer", reply(200, "<html>"), "unknown"],
      ["other outcome", reply(200, { outcome: "delivered" }), "unknown"],
      ["lost connection", (res: ServerResponse) => void res.destroy(), "unknown"],
      ["other server code", reply(503, { code: "INTERNAL" }), "unknown"],
      ["caller check not set up", reply(503, { code: "SERVICE_CALLER_UNCONFIGURED" }), "unavailable"],
      ["caller keys not readable", reply(503, { code: "SERVICE_KEYS_UNAVAILABLE" }), "unavailable"],
      ["refused request", reply(400, { code: "VALIDATION" }), "unavailable"],
      ["refused caller", reply(403, {}), "unavailable"],
    ] as const) {
      sends = [];
      answer = given;
      assert.equal(await sendAccessCode(INPUT), expected, name);
      assert.equal(sends.length, 1, `${name}: one attempt`);
    }

    // A refused token is not kept.
    answer = reply(401, {});
    assert.equal(await sendAccessCode(INPUT), "unavailable");
    answer = reply(200, { outcome: "accepted" });
    assert.equal(await sendAccessCode(INPUT), "accepted");
    assert.equal(tokenRequests.length, 2);

    // The undertaking code has its own switch and route: the access-code switch does not open it.
    sends = [];
    for (const value of [undefined, "false", "TRUE"]) {
      if (value === undefined) delete process.env.UNDERTAKING_CODE_SMS_ENABLED;
      else process.env.UNDERTAKING_CODE_SMS_ENABLED = value;
      assert.equal(undertakingCodeSmsReady(), false, `switch ${value}`);
      assert.equal(await sendUndertakingCode(INPUT), "unavailable");
    }
    assert.equal(sends.length, 0);
    Object.assign(process.env, { UNDERTAKING_CODE_SMS_ENABLED: "true", ACCESS_CODE_SMS_ENABLED: "false" });
    assert.deepEqual([undertakingCodeSmsReady(), accessCodeSmsReady()], [true, false]);
    route = "/internal/v1/sms/undertaking-code";
    assert.equal(await sendUndertakingCode(INPUT), "accepted");
    assert.deepEqual(sends[0].body, { message_key: INPUT.messageKey, recipient: "09121234567", code: CODE });
    for (const [given, expected] of [
      [reply(409, { code: "MESSAGE_KEY_REUSED" }), "unavailable"], [reply(200, { outcome: "refused" }), "refused"], [reply(500, {}), "unknown"],
    ] as const) {
      sends = [];
      answer = given;
      assert.equal(await sendUndertakingCode(INPUT), expected);
      assert.equal(sends.length, 1, "one attempt");
    }

    // So has the code that confirms a result: neither of the other switches opens it.
    sends = [];
    answer = reply(200, { outcome: "accepted" });
    process.env.ACCESS_CODE_SMS_ENABLED = "true";
    assert.equal(resultConfirmationSmsReady(), false);
    assert.equal(await sendResultConfirmationCode(INPUT), "unavailable");
    assert.equal(sends.length, 0);
    Object.assign(process.env, { RESULT_CONFIRMATION_SMS_ENABLED: "true", UNDERTAKING_CODE_SMS_ENABLED: "false", ACCESS_CODE_SMS_ENABLED: "false" });
    assert.deepEqual([resultConfirmationSmsReady(), undertakingCodeSmsReady(), accessCodeSmsReady()], [true, false, false]);
    route = "/internal/v1/sms/result-confirmation-code";
    assert.equal(await sendResultConfirmationCode(INPUT), "accepted");
    assert.equal(sends.length, 1);
  } finally {
    server.close();
    server.closeAllConnections();
  }
  // The kept connections have to be seen as closed first; a request on one of them would be "unknown".
  await new Promise((done) => setTimeout(done, 100));
  // No listener: the request never arrived.
  assert.equal(await sendUndertakingCode(INPUT), "unavailable");
  process.env.ACCESS_CODE_SMS_ENABLED = "true";
  assert.equal(await sendAccessCode(INPUT), "unavailable");
  console.log = log;
  for (const needle of [CODE, "9121234567", "synthetic-client-secret", "token-1"]) {
    assert.equal(logged.join("\n").includes(needle), false, "logs must not contain the code, the number or a credential");
  }
  rmSync(dir, { recursive: true, force: true });
  console.log("access-code-sms.test.ts: ok");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
