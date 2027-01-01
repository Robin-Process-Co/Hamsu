import assert from "node:assert/strict";
import { createServer, type Server } from "http";
import { generateKeyPairSync, sign, type KeyObject } from "crypto";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { test } from "../harness";
import { requireAdminCaller, requireReader, resetJwksCache, setReaderAuth } from "../../src/infra/auth";
import { KEY_STALE_MS, parseSigningKeySet, resetSigningKeys } from "../../src/infra/signing-keys";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
const next = generateKeyPairSync("rsa", { modulusLength: 2048 });
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
const nowS = () => Math.floor(Date.now() / 1000);
function token(claims: Record<string, unknown>, key: KeyObject = privateKey, alg = "RS256", kid: string | null = "k1"): string {
  const head = b64({ alg, ...(kid ? { kid } : {}), typ: "JWT" });
  const body = b64({ iat: nowS(), exp: nowS() + 50, ...claims });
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

// The delivered Admin key set (Decision D-163): a file, as Vault Agent renders it.
const dir = mkdtempSync(join(tmpdir(), "cfg-keys-"));
const keysFile = join(dir, "signing-keys.json");
const pub = (key: KeyObject, kid: string) => ({ ...key.export({ format: "jwk" }), kid, use: "sig", alg: "RS256" });
function deliver(serial: number, keys: unknown[], publishedAt: Date = new Date()): void {
  writeFileSync(keysFile, JSON.stringify({ serial, published_at: publishedAt.toISOString(), keys }));
}

const ENV = ["ADMIN_OIDC_ISSUER", "ADMIN_SIGNING_KEYS_FILE", "ADMIN_PANEL_CLIENT_ID", "CONFIG_COMMAND_CLIENT_ID", "CONFIG_COMMAND_AUDIENCE", "CONFIG_READ_OIDC_ISSUER", "CONFIG_READ_JWKS_URL", "CONFIG_READ_AUDIENCE", "CONFIG_READ_CLIENTS"];
async function withEnv(values: Record<string, string>, fn: () => Promise<void>) {
  for (const k of ENV) delete process.env[k];
  Object.assign(process.env, values);
  resetJwksCache();
  resetSigningKeys();
  setReaderAuth(null);
  deliver(1, [pub(publicKey, "k1")]);
  try { await fn(); } finally { for (const k of ENV) delete process.env[k]; }
}
const code = async (p: Promise<unknown>) => p.then(() => "ok", (e) => `${e.getStatus?.()} ${e.code}`);
const ISS = "https://admin-idp.test/realms/hamsu-admin";
const adminEnv = { ADMIN_OIDC_ISSUER: ISS, ADMIN_SIGNING_KEYS_FILE: keysFile, ADMIN_PANEL_CLIENT_ID: "hamsu-admin-panel", CONFIG_COMMAND_CLIENT_ID: "hamsu-admin-config-command", CONFIG_COMMAND_AUDIENCE: "hamsu-config-command" };
const svc = { iss: ISS, azp: "hamsu-admin-config-command", aud: "hamsu-config-command", sub: "svc-1", preferred_username: "service-account-hamsu-admin-config-command" };
let seq = 0;
const op = () => ({ iss: ISS, azp: "hamsu-admin-panel", aud: "hamsu-config-command", sub: "operator-1", sid: "sess-1", jti: `jti-${++seq}`, preferred_username: "operator.one" });
type CallOptions = { superAdmin?: unknown; service?: string | null; operator?: string | null; permission?: unknown; stated?: unknown; now?: number };
const call = (o: CallOptions = {}) =>
  requireAdminCaller(
    {
      authorization: o.service === null ? undefined : `Bearer ${o.service ?? token(svc)}`,
      operatorToken: o.operator === null ? undefined : o.operator ?? token(op()),
      permission: "permission" in o ? o.permission : "config:publish",
      statedOperatorId: o.stated,
      statedSuperAdmin: o.superAdmin,
    },
    ["config:publish"],
    o.now,
  );

test("admin command: unconfigured service refuses every caller", async () => {
  await withEnv({}, async () => assert.equal(await code(call()), "503 CONFIG_COMMAND_UNCONFIGURED"));
  for (const missing of Object.keys(adminEnv)) {
    const partial = { ...adminEnv } as Record<string, string>;
    delete partial[missing];
    await withEnv(partial, async () => assert.equal(await code(call()), "503 CONFIG_COMMAND_UNCONFIGURED", missing));
  }
});

test("admin command D-161: both tokens accepted; the operator is the operator token's subject", async () => {
  await withEnv(adminEnv, async () => {
    const caller = await call();
    assert.deepEqual(
      [caller.operatorId, caller.sessionId, caller.clientId, caller.permission, typeof caller.tokenId, caller.tokenExpiresAt > Date.now()],
      ["operator-1", "sess-1", "hamsu-admin-config-command", "config:publish", "string", true],
    );
    // A one-element audience list is the same audience.
    assert.equal((await call({ operator: token({ ...op(), aud: ["hamsu-config-command"] }) })).operatorId, "operator-1");
    // Stating the same operator changes nothing; the value is never used.
    assert.equal((await call({ stated: "operator-1" })).operatorId, "operator-1");
  });
});

test("admin command D-193: the Super Admin is proven by the token's role and the panel's statement together", async () => {
  await withEnv(adminEnv, async () => {
    const as = async (roles: unknown, superAdmin?: unknown) =>
      (await call({ operator: token({ ...op(), realm_access: roles }), superAdmin })).superAdmin;
    assert.equal(await as({ roles: ["super_admin", "other"] }, "true"), true);
    assert.equal(await as({ roles: ["super_admin"] }), false, "the role alone");
    for (const stated of ["TRUE", "1", "", true, ["true"]]) assert.equal(await as({ roles: ["super_admin"] }, stated), false);
    for (const roles of [undefined, null, {}, { roles: "super_admin" }, { roles: ["admin", "super_admin_x"] }]) assert.equal(await as(roles, "true"), false, "the statement alone");
  });
});

test("admin command D-161: a stated operator id is never trusted", async () => {
  await withEnv(adminEnv, async () => {
    // No operator token: a header naming an operator does not make a caller.
    assert.equal(await code(call({ operator: null, stated: "operator-1" })), "401 OPERATOR_TOKEN_INVALID");
    // A forged header naming someone else is refused, not ignored.
    assert.equal(await code(call({ stated: "operator-2" })), "403 OPERATOR_MISMATCH");
    assert.equal(await code(call({ stated: "" })), "403 OPERATOR_MISMATCH");
  });
});

test("admin command D-161: service token faults", async () => {
  await withEnv(adminEnv, async () => {
    const auth = "401 COMMAND_AUTH_REQUIRED";
    assert.equal(await code(call({ service: null })), auth);
    assert.equal(await code(call({ service: "a.b.c" })), auth);
    assert.equal(await code(call({ service: token(svc, other.privateKey) })), auth);
    assert.equal(await code(call({ service: token({ ...svc, iss: "https://idp.test/realms/hamsu-main" }) })), auth);
    assert.equal(await code(call({ service: token({ ...svc, iss: `${ISS}/` }) })), auth, "issuer is compared exactly");
    assert.equal(await code(call({ service: token({ ...svc, exp: nowS() - 31 }) })), auth);
    assert.equal(await code(call({ service: token(svc, privateKey, "none") })), auth);
    assert.equal(await code(call({ service: token(svc, privateKey, "RS256", null) })), auth, "a token without a key id is not tried against the only key");
    assert.equal(await code(call({ service: token(svc, privateKey, "RS256", "k9") })), auth, "an unknown key id never falls back to another key");
    assert.equal(await code(call({ service: token({ ...svc, aud: "hamsu-market-command" }) })), auth);
    assert.equal((await call({ service: token({ ...svc, exp: nowS() - 20 }) })).operatorId, "operator-1", "30 s of clock skew is tolerated");
    const client = "403 COMMAND_CLIENT_REJECTED";
    assert.equal(await code(call({ service: token({ ...svc, azp: "hamsu-admin-market-command" }) })), client);
    assert.equal(await code(call({ service: token({ ...svc, preferred_username: "operator.one" }) })), client, "a user token is not a service token");
    // The operator's own exchanged token is not a service token either.
    assert.equal(await code(call({ service: token(op()) })), client);
  });
});

test("admin command D-161: operator token faults", async () => {
  await withEnv(adminEnv, async () => {
    const bad = "401 OPERATOR_TOKEN_INVALID";
    const o = (patch: Record<string, unknown>, key: KeyObject = privateKey, alg = "RS256", kid: string | null = "k1") => call({ operator: token({ ...op(), ...patch }, key, alg, kid) });
    assert.equal(await code(call({ operator: null })), bad);
    assert.equal(await code(call({ operator: "x.y.z" })), bad);
    assert.equal(await code(o({}, other.privateKey)), bad);
    assert.equal(await code(o({}, privateKey, "none")), bad);
    assert.equal(await code(o({}, privateKey, "RS256", "k9")), bad);
    assert.equal(await code(o({ iss: "https://idp.test/realms/hamsu-main" })), bad);
    assert.equal(await code(o({ exp: nowS() - 31 })), bad);
    // Issued for another API, or for this API and anything else.
    assert.equal(await code(o({ aud: "hamsu-market-command" })), bad);
    assert.equal(await code(o({ aud: ["hamsu-config-command", "account"] })), bad);
    assert.equal(await code(o({ aud: undefined })), bad);
    // Not issued to the Admin Panel by exchange.
    assert.equal(await code(o({ azp: "hamsu-admin-config-command" })), bad);
    assert.equal(await code(o({ azp: "some-other-client" })), bad);
    // No session, no subject, no token id.
    assert.equal(await code(o({ sid: undefined })), bad);
    assert.equal(await code(o({ sub: undefined })), bad);
    assert.equal(await code(o({ jti: undefined })), bad);
    // A service account is never an operator: the service token cannot be presented as the operator.
    assert.equal(await code(o({ preferred_username: "service-account-hamsu-admin-panel" })), bad);
    assert.equal(await code(call({ operator: token(svc) })), bad);
    // Longer than 60 seconds, or without an issue time.
    assert.equal(await code(o({ iat: nowS(), exp: nowS() + 61 })), bad);
    assert.equal(await code(o({ iat: undefined })), bad);
    assert.equal(await code(o({ iat: nowS() + 120, exp: nowS() + 150 })), bad);
    assert.equal((await o({ iat: nowS(), exp: nowS() + 60 })).operatorId, "operator-1");
  });
});

test("admin command: only the permission the route needs is accepted", async () => {
  await withEnv(adminEnv, async () => {
    for (const p of ["config:view", "config:manage", "config:approve", "catalog:publish", "super_admin", "*", null, "", undefined]) {
      assert.equal(await code(call({ permission: p })), "403 PERMISSION_KEY_NOT_APPROVED", String(p));
    }
  });
});

test("signing keys D-163: only public RS256 keys; a private or symmetric member refuses the whole set", () => {
  const good = { serial: 3, published_at: "2026-12-24T10:00:00Z", keys: [pub(publicKey, "k1")] };
  assert.deepEqual(parseSigningKeySet(JSON.stringify(good)).keys.map((k) => [k.kid, k.kty, k.alg, k.use]), [["k1", "RSA", "RS256", "sig"]]);
  const refused = (doc: unknown) => assert.throws(() => parseSigningKeySet(JSON.stringify(doc)));
  for (const member of ["d", "p", "q", "dp", "dq", "qi", "k"]) refused({ ...good, keys: [pub(publicKey, "k1"), { ...pub(next.publicKey, "k2"), [member]: "x" }] });
  refused({ ...good, keys: [{ kty: "oct", kid: "s", use: "sig", alg: "HS256", k: "c2VjcmV0" }] });
  refused({ ...good, keys: [{ ...pub(publicKey, "k1"), alg: "RS512" }] });
  refused({ ...good, keys: [{ ...pub(publicKey, "k1"), use: "enc" }] });
  refused({ ...good, keys: [{ ...pub(publicKey, "k1"), kid: "" }] });
  refused({ ...good, keys: [pub(publicKey, "k1"), pub(next.publicKey, "k1")] });
  refused({ ...good, keys: [] });
  refused({ ...good, serial: 0 });
  refused({ ...good, serial: "3" });
  refused({ ...good, published_at: "yesterday" });
  refused({ keys: [pub(publicKey, "k1")] });
  assert.throws(() => parseSigningKeySet("not json"));
});

test("signing keys D-163: higher serial only, last good set kept, rotation by key id, stale set fails closed", async () => {
  // Both tokens issued at the simulated time `now`, signed with the given key.
  const at = (now: number, key: KeyObject = privateKey, kid = "k1") => {
    const time = { iat: Math.floor(now / 1000), exp: Math.floor(now / 1000) + 50 };
    return call({ now, service: token({ ...svc, ...time }, key, "RS256", kid), operator: token({ ...op(), ...time }, key, "RS256", kid) });
  };
  await withEnv(adminEnv, async () => {
    const t0 = Date.now();
    const minutes = (n: number) => t0 + n * 60 * 1000;
    assert.equal((await at(t0)).operatorId, "operator-1");
    // An unknown key id causes one re-read; the file still holds serial 1, so the token is refused.
    assert.equal(await code(at(t0 + 2000, next.privateKey, "k2")), "401 COMMAND_AUTH_REQUIRED");
    // A lower or equal serial is ignored, even if it carries the new key.
    deliver(1, [pub(next.publicKey, "k2")]);
    assert.equal(await code(at(t0 + 4000, next.privateKey, "k2")), "401 COMMAND_AUTH_REQUIRED");
    // A malformed or private-bearing delivery changes nothing: the last good set keeps working.
    writeFileSync(keysFile, "{ broken");
    assert.equal((await at(minutes(6))).operatorId, "operator-1");
    deliver(5, [{ ...pub(next.publicKey, "k2"), d: "leak" }]);
    assert.equal((await at(minutes(12))).operatorId, "operator-1");
    // Overlap: serial 2 carries both keys; tokens of either key are accepted without a restart.
    deliver(2, [pub(publicKey, "k1"), pub(next.publicKey, "k2")]);
    assert.equal((await at(minutes(13), next.privateKey, "k2")).operatorId, "operator-1");
    assert.equal((await at(minutes(14))).operatorId, "operator-1");
    // A token naming k2 but signed with another key is still refused.
    assert.equal(await code(at(minutes(15), other.privateKey, "k2")), "401 COMMAND_AUTH_REQUIRED");
    // The old key is withdrawn with serial 3: its tokens stop at the next read.
    deliver(3, [pub(next.publicKey, "k2")]);
    assert.equal(await code(at(minutes(21))), "401 COMMAND_AUTH_REQUIRED");
    assert.equal((await at(minutes(22), next.privateKey, "k2")).operatorId, "operator-1");
  });
  await withEnv(adminEnv, async () => {
    // Exactly 24 hours old is still usable; one second more is stale and refuses commands.
    const published = new Date(Date.now() - 1000);
    deliver(7, [pub(publicKey, "k1")], published);
    const after = (ms: number) => published.getTime() + ms;
    const live = (now: number) => at(now);
    assert.equal((await live(after(KEY_STALE_MS))).operatorId, "operator-1");
    assert.equal(await code(live(after(KEY_STALE_MS + 1000))), "503 SIGNING_KEYS_STALE");
  });
  await withEnv({ ...adminEnv, ADMIN_SIGNING_KEYS_FILE: join(dir, "absent.json") }, async () => {
    assert.equal(await code(call()), "503 SIGNING_KEYS_STALE", "no delivered set: commands are refused");
  });
});

test("consumer read: refused until a credential source is configured", async () => {
  await withEnv({}, async () => assert.equal(await code(requireReader(`Bearer ${token(svc)}`)), "503 CONFIG_READ_UNCONFIGURED"));
  await withEnv({ CONFIG_READ_OIDC_ISSUER: "http://idp/main", CONFIG_READ_JWKS_URL: await jwks(), CONFIG_READ_AUDIENCE: "cfg-read", CONFIG_READ_CLIENTS: "x=not-a-service" }, async () =>
    assert.equal(await code(requireReader(`Bearer ${token(svc)}`)), "503 CONFIG_READ_UNCONFIGURED"));
});

const read = { iss: "http://idp/main", aud: "cfg-read", preferred_username: "service-account-x" };
test("consumer read: the token's client decides which consumer it is; an Admin command token is not a reader", async () => {
  const env = { CONFIG_READ_OIDC_ISSUER: "http://idp/main", CONFIG_READ_JWKS_URL: await jwks(), CONFIG_READ_AUDIENCE: "cfg-read", CONFIG_READ_CLIENTS: "opp-cfg=opportunity-service, comp-cfg=competition-service" };
  await withEnv(env, async () => {
    assert.equal(await requireReader(`Bearer ${token({ ...read, azp: "opp-cfg" })}`), "opportunity-service");
    assert.equal(await requireReader(`Bearer ${token({ ...read, azp: "comp-cfg", aud: ["x", "cfg-read"] })}`), "competition-service");
    assert.equal(await code(requireReader(`Bearer ${token({ ...read, azp: "someone" })}`)), "403 CLIENT_REJECTED");
    assert.equal(await code(requireReader(`Bearer ${token(svc)}`)), "401 UNAUTHORIZED");
    assert.equal(await code(requireReader(undefined)), "401 UNAUTHORIZED");
    // Decision D-163: a reader is a service account; a user token of the same realm is not, and a key id must match.
    assert.equal(await code(requireReader(`Bearer ${token({ ...read, azp: "opp-cfg", preferred_username: "someone" })}`)), "403 CLIENT_REJECTED");
    assert.equal(await code(requireReader(`Bearer ${token({ ...read, azp: "opp-cfg" }, privateKey, "RS256", "k9")}`)), "401 UNAUTHORIZED");
    assert.equal(await code(requireReader(`Bearer ${token({ ...read, azp: "opp-cfg" }, privateKey, "RS256", null)}`)), "401 UNAUTHORIZED");
    assert.equal(await code(requireReader(`Bearer ${token({ ...read, azp: "opp-cfg", aud: "hamsu-config-command" })}`)), "403 AUDIENCE_REJECTED");
  });
});
