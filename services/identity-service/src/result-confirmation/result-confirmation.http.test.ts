/** The three routes over real HTTP: who gets in, what is accepted, and what reaches the service. No database. */
import "reflect-metadata";
import { strict as assert } from "assert";
import { createSign, generateKeyPairSync } from "crypto";
import { createServer } from "http";
import type { AddressInfo } from "net";
import { Module, ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { ResultConfirmationController } from "./result-confirmation.controller";
import { ResultConfirmationService } from "./result-confirmation.service";

const ISSUER = "http://issuer.test/realms/hamsu-services";
const AUDIENCE = "hamsu-result-confirmation";
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
function bearer(claims: Record<string, unknown> = {}): string {
  const body = `${b64({ alg: "RS256", kid: "k1" })}.${b64({
    iss: ISSUER, aud: AUDIENCE, azp: "svc-competition-service", exp: Math.floor(Date.now() / 1000) + 60, ...claims,
  })}`;
  return `Bearer ${body}.${createSign("RSA-SHA256").update(body).sign(privateKey).toString("base64url")}`;
}

const calls: Array<[string, unknown]> = [];
const record = (name: string) => async (input: unknown) => { calls.push([name, input]); return { answered: name }; };

@Module({
  controllers: [ResultConfirmationController],
  providers: [{ provide: ResultConfirmationService, useValue: { sendCode: record("code"), check: record("check"), close: record("close") } }],
})
class RoutesModule {}

async function run() {
  const keys = createServer((_req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1", use: "sig" }] }));
  });
  await new Promise<void>((done) => keys.listen(0, "127.0.0.1", done));
  Object.assign(process.env, {
    PARTICIPATION_OIDC_ISSUER: ISSUER, PARTICIPATION_JWKS_URL: `http://127.0.0.1:${(keys.address() as AddressInfo).port}/certs`,
    RESULT_CONFIRMATION_AUDIENCE: AUDIENCE, RESULT_CONFIRMATION_CLIENTS: "svc-competition-service",
  });
  const app = await NestFactory.create(RoutesModule, { logger: false });
  // As in main.ts.
  app.useGlobalPipes(new ValidationPipe({
    whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true },
  }));
  await app.listen(0, "127.0.0.1");
  const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/internal/identity/result-confirmation`;
  const post = async (route: string, body: unknown, authorization?: string) => {
    const res = await fetch(`${base}/${route}`, {
      method: "POST", headers: { "content-type": "application/json", ...(authorization ? { authorization } : {}) }, body: JSON.stringify(body),
    });
    return { status: res.status, cache: res.headers.get("cache-control"), body: await res.json() as { answered?: string; code?: string } };
  };

  const id = (n: number) => `6f1c0c6e-0000-4000-8000-00000000000${n}`;
  const close = { confirmation_id: id(1), role: "winner", party_id: id(2) };
  const code = { ...close, account_id: id(3) };
  const check = { ...code, request_id: id(4), code: "012345" };
  const named = { confirmationId: id(1), role: "winner", partyId: id(2) };
  const routes = [
    ["code", code, { ...named, accountId: id(3) }],
    ["check", check, { ...named, accountId: id(3), requestId: id(4), code: "012345" }],
    ["close", close, named],
  ] as const;
  try {
    for (const [route, body, expected] of routes) {
      for (const [authorization, status] of [
        [undefined, 401], [bearer({ aud: "hamsu-participation-read" }), 401], [bearer({ exp: 1 }), 401],
        [bearer({ azp: "svc-contract-service" }), 403], [bearer({ azp: "svc-identity-service" }), 403],
      ] as const) assert.equal((await post(route, body, authorization)).status, status, `${route} ${status}`);
      for (const wrong of [
        { ...body, confirmation_id: "1" }, { ...body, role: "participant" }, { ...body, party_id: undefined }, { ...body, extra: "x" },
      ]) assert.equal((await post(route, wrong, bearer())).status, 400, `${route} ${JSON.stringify(wrong)}`);
      assert.deepEqual(calls, [], "nothing refused reaches the service");

      const answer = await post(route, body, bearer());
      assert.deepEqual([answer.status, answer.cache, answer.body], [200, "no-store", { answered: route }]);
      assert.deepEqual(calls.splice(0), [[route, expected]]);
    }
    for (const wrong of [
      { ...check, code: "12345" }, { ...check, code: "1234567" }, { ...check, code: "۰۱۲۳۴۵" }, { ...check, code: undefined }, { ...check, request_id: "x" },
    ]) assert.equal((await post("check", wrong, bearer())).status, 400);
    assert.equal((await post("code", close, bearer())).status, 400, "the account is required");
    assert.equal((await post("close", code, bearer())).status, 400, "close takes no account");
    delete process.env.RESULT_CONFIRMATION_CLIENTS;
    for (const [route, body] of routes) assert.equal((await post(route, body, bearer())).status, 503, "closed without its settings");
    assert.deepEqual(calls, []);
  } finally {
    await app.close();
    keys.close();
    keys.closeAllConnections();
  }
  console.log("result-confirmation.http.test.ts: ok");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
