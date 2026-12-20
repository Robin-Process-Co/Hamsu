/**
 * D-141 internal command caller: signed Admin IdP client token, exact audience and azp.
 * Uses a locally generated RSA key and a fake JWKS endpoint. No live IdP.
 */
import { strict as assert } from "assert";
import { HttpException } from "@nestjs/common";
import { createSign, generateKeyPairSync, type KeyObject } from "crypto";
import { assertKycCommandClaims, authenticateKycCommandCaller } from "./kyc-command-auth";

const ISSUER = "http://keycloak-admin:8080/realms/hamsu-admin";
const CLIENT = "hamsu-admin-kyc-command";
const AUDIENCE = "hamsu-identity-kyc-command";

function b64(input: object): string {
  return Buffer.from(JSON.stringify(input)).toString("base64url");
}

function sign(key: KeyObject, payload: Record<string, unknown>, kid = "k1"): string {
  const head = b64({ alg: "RS256", typ: "JWT", kid });
  const body = b64(payload);
  const signer = createSign("RSA-SHA256");
  signer.update(`${head}.${body}`);
  return `${head}.${body}.${signer.sign(key).toString("base64url")}`;
}

function status(err: unknown): number {
  return err instanceof HttpException ? err.getStatus() : -1;
}

async function run() {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = publicKey.export({ format: "jwk" }) as Record<string, string>;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ keys: [{ ...jwk, kid: "k1", alg: "RS256" }] }), { status: 200 })) as typeof fetch;

  process.env.ADMIN_OIDC_ISSUER = ISSUER;
  process.env.ADMIN_OIDC_JWKS_URL = "http://keycloak-admin:8080/certs";
  const exp = Math.floor(Date.now() / 1000) + 60;
  const good = { iss: ISSUER, exp, azp: CLIENT, aud: [AUDIENCE], client_id: CLIENT };

  // Unconfigured caller fails closed.
  delete process.env.KYC_COMMAND_CLIENT_ID;
  delete process.env.KYC_COMMAND_AUDIENCE;
  await assert.rejects(() => authenticateKycCommandCaller(sign(privateKey, good)), (e) => status(e) === 503);

  process.env.KYC_COMMAND_CLIENT_ID = CLIENT;
  process.env.KYC_COMMAND_AUDIENCE = AUDIENCE;

  await authenticateKycCommandCaller(sign(privateKey, good));
  await authenticateKycCommandCaller(sign(privateKey, { ...good, aud: AUDIENCE }));

  await assert.rejects(() => authenticateKycCommandCaller(null), (e) => status(e) === 401);
  // Operator token from the Admin panel client is not the command caller.
  await assert.rejects(
    () => authenticateKycCommandCaller(sign(privateKey, { ...good, azp: "hamsu-admin-panel", client_id: undefined })),
    (e) => status(e) === 403,
  );
  await assert.rejects(
    () => authenticateKycCommandCaller(sign(privateKey, { ...good, aud: ["account"] })),
    (e) => status(e) === 403,
  );
  await assert.rejects(
    () => authenticateKycCommandCaller(sign(privateKey, { ...good, client_id: "other" })),
    (e) => status(e) === 403,
  );
  await assert.rejects(
    () => authenticateKycCommandCaller(sign(privateKey, { ...good, exp: Math.floor(Date.now() / 1000) - 5 })),
    (e) => status(e) === 401,
  );
  await assert.rejects(
    () => authenticateKycCommandCaller(sign(privateKey, { ...good, iss: "http://keycloak:8080/realms/hamsu-main" })),
    (e) => status(e) === 403,
  );
  await assert.rejects(
    () => authenticateKycCommandCaller(sign(other.privateKey, good)),
    (e) => status(e) === 401,
  );
  await assert.rejects(
    () => authenticateKycCommandCaller(`${b64({ alg: "none" })}.${b64(good)}.`),
    (e) => status(e) === 401,
  );

  assert.throws(() => assertKycCommandClaims({ ...good, aud: undefined }, CLIENT, AUDIENCE), (e) => status(e) === 403);
  assert.throws(() => assertKycCommandClaims({ ...good, azp: undefined }, CLIENT, AUDIENCE), (e) => status(e) === 403);

  globalThis.fetch = realFetch;
  console.log("kyc-command-auth.test.ts: ok");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
