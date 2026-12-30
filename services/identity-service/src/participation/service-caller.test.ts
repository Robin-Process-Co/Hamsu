/** Service caller of the participation context (D-163, D-172). Local key set; no database. */
import { strict as assert } from "assert";
import { generateKeyPairSync, sign, type KeyObject } from "crypto";
import { createServer } from "http";
import type { AddressInfo } from "net";
import { HttpException } from "@nestjs/common";
import { requireParticipationCaller, requirePartyRecipientsCaller, requirePartyRestrictionCaller, requirePartyStandingCaller, requireResultConfirmationCaller } from "./service-caller";

const a = generateKeyPairSync("rsa", { modulusLength: 2048 });
const b = generateKeyPairSync("rsa", { modulusLength: 2048 });
const ISSUER = "http://idp.test/realms/hamsu-services";
const AUD = "hamsu-participation-read";
const now = () => Math.floor(Date.now() / 1000);

function token(claims: Record<string, unknown> = {}, key: KeyObject = a.privateKey, header: Record<string, unknown> = {}) {
  const part = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const body = `${part({ alg: "RS256", kid: "a", ...header })}.${part({ iss: ISSUER, aud: AUD, azp: "svc-opportunity-service", exp: now() + 60, ...claims })}`;
  return `Bearer ${body}.${sign("RSA-SHA256", Buffer.from(body), key).toString("base64url")}`;
}

async function outcome(authorization: string | undefined, check = requireParticipationCaller): Promise<string> {
  try {
    return await check(authorization);
  } catch (err) {
    if (!(err instanceof HttpException)) throw err;
    return `${err.getStatus()} ${(err.getResponse() as { code: string }).code}`;
  }
}

async function run() {
  let fetches = 0;
  const server = createServer((_req, res) => {
    fetches += 1;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ keys: [{ ...a.publicKey.export({ format: "jwk" }), kid: "a", use: "sig" }] }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const jwks = `http://127.0.0.1:${(server.address() as AddressInfo).port}/certs`;

  for (const k of ["PARTICIPATION_OIDC_ISSUER", "PARTICIPATION_JWKS_URL", "PARTICIPATION_AUDIENCE", "PARTICIPATION_CLIENTS"]) delete process.env[k];
  assert.equal(await outcome(token()), "503 PARTICIPATION_CALLER_UNCONFIGURED", "nothing configured: everyone is refused");
  Object.assign(process.env, {
    PARTICIPATION_OIDC_ISSUER: ISSUER, PARTICIPATION_JWKS_URL: jwks, PARTICIPATION_AUDIENCE: AUD,
    PARTICIPATION_CLIENTS: "svc-opportunity-service, svc-competition-service",
  });

  assert.equal(await outcome(token()), "svc-opportunity-service");
  assert.equal(await outcome(token({ azp: "svc-competition-service", aud: ["other", AUD] })), "svc-competition-service");
  const refused = "401 SERVICE_TOKEN_REJECTED";
  assert.equal(await outcome(undefined), refused);
  assert.equal(await outcome("Bearer nonsense"), refused);
  assert.equal(await outcome(token({ iss: "http://idp.test/realms/hamsu-main" })), refused, "a user-realm token");
  assert.equal(await outcome(token({ iss: "http://admin.test/realms/hamsu-admin" })), refused, "an Admin token");
  assert.equal(await outcome(token({ aud: "hamsu-config-read" })), refused, "a token for another service");
  assert.equal(await outcome(token({ exp: now() - 1 })), refused);
  assert.equal(await outcome(token({ exp: undefined })), refused);
  assert.equal(await outcome(token({ nbf: now() + 60 })), refused);
  assert.equal(await outcome(token({}, b.privateKey)), refused, "a foreign signature");
  assert.equal(await outcome(token({}, a.privateKey, { alg: "none" })), refused);
  assert.equal(await outcome(token({}, a.privateKey, { alg: "HS256" })), refused);
  assert.equal(await outcome(token({ azp: "hamsu-pwa" })), "403 SERVICE_CLIENT_REJECTED");
  assert.equal(await outcome(token({ azp: undefined })), "403 SERVICE_CLIENT_REJECTED");
  for (let i = 0; i < 5; i += 1) assert.equal(await outcome(token({}, a.privateKey, { kid: "unknown" })), refused);
  assert.equal(fetches, 1, "unknown keys do not flood the issuer");

  // The recipients read (TD-034) has its own audience and client; nothing carries over in either direction.
  const recipients = (claims: Record<string, unknown> = {}) =>
    outcome(token({ aud: "hamsu-party-recipients-read", azp: "svc-notification-service", ...claims }), requirePartyRecipientsCaller);
  assert.equal(await recipients(), "503 PARTICIPATION_CALLER_UNCONFIGURED", "its own settings are missing");
  Object.assign(process.env, { PARTY_RECIPIENTS_AUDIENCE: "hamsu-party-recipients-read", PARTY_RECIPIENTS_CLIENTS: "svc-notification-service" });
  assert.equal(await recipients(), "svc-notification-service");
  assert.equal(await recipients({ aud: AUD }), refused, "a participation token");
  assert.equal(await recipients({ azp: "svc-opportunity-service" }), "403 SERVICE_CLIENT_REJECTED");
  assert.equal(await outcome(token({ aud: "hamsu-party-recipients-read" })), refused, "a recipients token at the participation context");
  assert.equal(await outcome(token({ azp: "svc-notification-service" })), "403 SERVICE_CLIENT_REJECTED");

  // The code route (D-291): one audience and one client, which may also read the participation context.
  const confirming = (claims: Record<string, unknown> = {}) =>
    outcome(token({ aud: "hamsu-result-confirmation", azp: "svc-competition-service", ...claims }), requireResultConfirmationCaller);
  assert.equal(await confirming(), "503 PARTICIPATION_CALLER_UNCONFIGURED", "its own settings are missing");
  Object.assign(process.env, { RESULT_CONFIRMATION_AUDIENCE: "hamsu-result-confirmation", RESULT_CONFIRMATION_CLIENTS: "svc-competition-service" });
  assert.equal(await confirming(), "svc-competition-service");
  assert.equal(await confirming({ aud: AUD }), refused, "a participation token");
  for (const azp of ["svc-contract-service", "svc-opportunity-service"]) assert.equal(await confirming({ azp }), "403 SERVICE_CLIENT_REJECTED");
  assert.equal(await outcome(token({ aud: "hamsu-result-confirmation", azp: "svc-competition-service" })), refused, "its token at the participation context");

  // The standing of a party (D-291): the same caller with yet another audience.
  const standing = (claims: Record<string, unknown> = {}) =>
    outcome(token({ aud: "hamsu-party-standing-read", azp: "svc-competition-service", ...claims }), requirePartyStandingCaller);
  assert.equal(await standing(), "503 PARTICIPATION_CALLER_UNCONFIGURED", "its own settings are missing");
  Object.assign(process.env, { PARTY_STANDING_AUDIENCE: "hamsu-party-standing-read", PARTY_STANDING_CLIENTS: "svc-competition-service" });
  assert.equal(await standing(), "svc-competition-service");
  for (const aud of [AUD, "hamsu-result-confirmation"]) assert.equal(await standing({ aud }), refused, aud);
  for (const azp of ["svc-contract-service", "svc-opportunity-service"]) assert.equal(await standing({ azp }), "403 SERVICE_CLIENT_REJECTED");
  assert.equal(await confirming({ aud: "hamsu-party-standing-read" }), refused, "its token at the code route");

  // The restrictions of every party (D-229): two callers, an audience of its own.
  const restricting = (claims: Record<string, unknown> = {}) =>
    outcome(token({ aud: "hamsu-party-restriction-read", azp: "svc-competition-service", ...claims }), requirePartyRestrictionCaller);
  assert.equal(await restricting(), "503 PARTICIPATION_CALLER_UNCONFIGURED", "its own settings are missing");
  Object.assign(process.env, { PARTY_RESTRICTION_AUDIENCE: "hamsu-party-restriction-read", PARTY_RESTRICTION_CLIENTS: "svc-competition-service,svc-opportunity-service" });
  for (const azp of ["svc-competition-service", "svc-opportunity-service"]) assert.equal(await restricting({ azp }), azp);
  for (const aud of [AUD, "hamsu-party-standing-read"]) assert.equal(await restricting({ aud }), refused, aud);
  for (const azp of ["svc-contract-service", "svc-notification-service"]) assert.equal(await restricting({ azp }), "403 SERVICE_CLIENT_REJECTED");
  assert.equal(await standing({ aud: "hamsu-party-restriction-read" }), refused, "its token at the standing");

  await new Promise((r) => server.close(r));
  process.env.PARTICIPATION_JWKS_URL = jwks.replace("/certs", "/gone");
  assert.equal(await outcome(token()), "503 SERVICE_KEYS_UNAVAILABLE");
  console.log("service-caller.test.ts: ok");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
