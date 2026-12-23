import assert from "node:assert/strict";
import { createServer, type Server } from "http";
import { generateKeyPairSync, sign, type KeyObject } from "crypto";
import { test } from "../harness";
import { requireAdminCaller, requireReader, resetJwksCache, setReaderAuth } from "../../src/infra/auth";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
function token(claims: Record<string, unknown>, key: KeyObject = privateKey, alg = "RS256"): string {
  const head = b64({ alg, kid: "k1", typ: "JWT" });
  const body = b64({ exp: Math.floor(Date.now() / 1000) + 300, ...claims });
  return `${head}.${body}.${sign("RSA-SHA256", Buffer.from(`${head}.${body}`), key).toString("base64url")}`;
}
let server: Server | null = null;
async function jwks(): Promise<string> {
  if (!server) {
    server = createServer((_, res) => res.end(JSON.stringify({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1" }] })));
    await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
    server.unref();
  }
  return `http://127.0.0.1:${(server.address() as { port: number }).port}/jwks`;
}
const ENV = ["ADMIN_OIDC_ISSUER", "ADMIN_OIDC_JWKS_URL", "CONFIG_COMMAND_CLIENT_ID", "CONFIG_COMMAND_AUDIENCE", "CONFIG_READ_OIDC_ISSUER", "CONFIG_READ_JWKS_URL", "CONFIG_READ_AUDIENCE", "CONFIG_READ_CLIENTS"];
async function withEnv(values: Record<string, string>, fn: () => Promise<void>) {
  for (const k of ENV) delete process.env[k];
  Object.assign(process.env, values);
  resetJwksCache();
  setReaderAuth(null);
  try { await fn(); } finally { for (const k of ENV) delete process.env[k]; }
}
const code = async (p: Promise<unknown>) => p.then(() => "ok", (e) => `${e.getStatus?.()} ${e.code}`);
const adminEnv = async () => ({ ADMIN_OIDC_ISSUER: "http://idp/admin", ADMIN_OIDC_JWKS_URL: await jwks(), CONFIG_COMMAND_CLIENT_ID: "cfg-cmd", CONFIG_COMMAND_AUDIENCE: "cfg-api" });
const good = { iss: "http://idp/admin", azp: "cfg-cmd", aud: "cfg-api" };
const call = (t: string | undefined, permission: unknown = "config:publish", operatorId: unknown = "op-1") =>
  requireAdminCaller({ authorization: t ? `Bearer ${t}` : undefined, operatorId, permission }, ["config:publish"]);

test("admin command: unconfigured service refuses every caller", async () => {
  await withEnv({}, async () => assert.equal(await code(call(token(good))), "503 CONFIG_COMMAND_UNCONFIGURED"));
  const env = await adminEnv();
  for (const missing of Object.keys(env)) {
    const partial = { ...env } as Record<string, string>;
    delete partial[missing];
    await withEnv(partial, async () => assert.equal(await code(call(token(good))), "503 CONFIG_COMMAND_UNCONFIGURED", missing));
  }
});

test("admin command: a valid token with the route's permission and an operator is accepted", async () => {
  await withEnv(await adminEnv(), async () => {
    assert.deepEqual(await call(token(good)), { operatorId: "op-1", permission: "config:publish" });
  });
});

test("admin command: wrong signature, issuer, audience, client, algorithm, expiry, permission or operator is refused", async () => {
  await withEnv(await adminEnv(), async () => {
    assert.equal(await code(call(undefined)), "401 UNAUTHORIZED");
    assert.equal(await code(call(token(good, other.privateKey))), "401 UNAUTHORIZED");
    assert.equal(await code(call(token({ ...good, iss: "http://idp/main" }))), "401 UNAUTHORIZED");
    assert.equal(await code(call(token({ ...good, exp: Math.floor(Date.now() / 1000) - 5 }))), "401 UNAUTHORIZED");
    assert.equal(await code(call(token(good, privateKey, "none"))), "401 UNAUTHORIZED");
    assert.equal(await code(call(token({ ...good, aud: "hamsu-market-command" }))), "403 AUDIENCE_REJECTED");
    assert.equal(await code(call(token({ ...good, azp: "hamsu-admin-market-command" }))), "403 CLIENT_REJECTED");
    for (const p of ["config:view", "config:manage", "config:approve", "catalog:publish", "super_admin", "*", null, ""]) {
      assert.equal(await code(call(token(good), p)), "403 COMMAND_PERMISSION_REJECTED", String(p));
    }
    assert.equal(await code(call(token(good), "config:publish", "")), "403 COMMAND_OPERATOR_MISSING");
  });
});

test("consumer read: refused until a credential source is configured", async () => {
  await withEnv({}, async () => assert.equal(await code(requireReader(`Bearer ${token(good)}`)), "503 CONFIG_READ_UNCONFIGURED"));
  await withEnv({ CONFIG_READ_OIDC_ISSUER: "http://idp/main", CONFIG_READ_JWKS_URL: await jwks(), CONFIG_READ_AUDIENCE: "cfg-read", CONFIG_READ_CLIENTS: "x=not-a-service" }, async () =>
    assert.equal(await code(requireReader(`Bearer ${token(good)}`)), "503 CONFIG_READ_UNCONFIGURED"));
});

test("consumer read: the token's client decides which consumer it is; an Admin command token is not a reader", async () => {
  const env = { CONFIG_READ_OIDC_ISSUER: "http://idp/main", CONFIG_READ_JWKS_URL: await jwks(), CONFIG_READ_AUDIENCE: "cfg-read", CONFIG_READ_CLIENTS: "opp-cfg=opportunity-service, comp-cfg=competition-service" };
  await withEnv(env, async () => {
    assert.equal(await requireReader(`Bearer ${token({ iss: "http://idp/main", azp: "opp-cfg", aud: "cfg-read" })}`), "opportunity-service");
    assert.equal(await requireReader(`Bearer ${token({ iss: "http://idp/main", azp: "comp-cfg", aud: ["x", "cfg-read"] })}`), "competition-service");
    assert.equal(await code(requireReader(`Bearer ${token({ iss: "http://idp/main", azp: "someone", aud: "cfg-read" })}`)), "403 CLIENT_REJECTED");
    assert.equal(await code(requireReader(`Bearer ${token(good)}`)), "401 UNAUTHORIZED");
    assert.equal(await code(requireReader(undefined)), "401 UNAUTHORIZED");
  });
});
