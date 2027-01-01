/**
 * Admin Finnotech credential management against a fake Vault (TASK 11B). Synthetic values only.
 * Covers: atomic bundle writes, write-only secrets, explicit replacement, check-and-set conflicts,
 * rollback, history without values, token validation/refresh gating, Vault outage, geo-block.
 */
const assert = require("assert");
const path = require("path");

const { register } = require("ts-node");
register({
  transpileOnly: true,
  compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
  project: path.join(__dirname, "../../tsconfig.json"),
});

const { startFakeVault } = require("./test-fixtures/fake-vault.cjs");
const settings = require("./finnotech-settings.ts");
const token = require("./finnotech-token.ts");
const readiness = require("./finnotech-readiness.ts");

const SECRET = "synth-secret-A1";
const ACCESS = "synth-access-token-B2";
const REFRESH = "synth-refresh-token-C3";
const CONFIG = "test/main/finnotech/config";
const TOKENS = "test/main/finnotech/tokens";

const noServices = Object.fromEntries(settings.FINNOTECH_SERVICE_KEYS.map((k) => [k, false]));

function jwt(payload) {
  const part = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
  return `${part({ alg: "HS256" })}.${part(payload)}.sig`;
}

function noLeak(value, label) {
  const text = JSON.stringify(value);
  for (const s of [SECRET, ACCESS, REFRESH, "synth-secret-rotated", "0012345678"]) {
    assert.equal(text.includes(s), false, `${label} leaked a confidential value`);
  }
}

(async () => {
  const audits = [];
  settings.setFinnotechAuditWriter(async (entry) => {
    audits.push(entry);
  });

  // Without Vault configuration the page reports storage not ready and saves are refused.
  delete process.env.VAULT_ADDR;
  settings.resetFinnotechVaultClient();
  const unready = await settings.getFinnotechPublicSettings();
  assert.equal(unready.secureStorageReady, false);
  await assert.rejects(
    settings.updateFinnotechSettings({ actorId: "a", clientId: "c", environment: "sandbox", services: noServices }),
    /FINNOTECH_STORAGE_UNCONFIGURED/,
  );

  const vault = await startFakeVault();
  settings.resetFinnotechVaultClient();

  const empty = await settings.getFinnotechPublicSettings();
  assert.equal(empty.configVersion, 0);
  assert.equal(empty.configured, false);
  assert.deepEqual(empty.missingFields, ["environment", "clientId", "clientSecret", "nid"]);
  assert.equal(empty.serviceStatus.smsShahkar.state, "contract_clarification");
  assert.equal(empty.serviceStatus.authorizedSignatories.state, "not_contracted");
  // Contracted, and still neither configured nor switched on.
  assert.equal(empty.serviceStatus.shahkar.state, "not_configured");
  assert.equal(empty.serviceStatus.identificationInquiry.state, "not_configured");

  // All four primary credentials in one save: one atomic Vault version.
  const first = await settings.updateFinnotechSettings({
    actorId: "admin-1",
    clientId: "client-one",
    nid: "0012345678",
    environment: "sandbox",
    secret: SECRET,
    accessToken: ACCESS,
    refreshToken: REFRESH,
    services: { ...noServices, identificationInquiry: true },
  });
  assert.equal(vault.version(CONFIG), 1);
  assert.equal(vault.writes.length, 1);
  const stored = vault.get(CONFIG);
  assert.equal(stored.clientSecret, SECRET);
  assert.equal(stored.accessToken, ACCESS);
  assert.equal(stored.refreshToken, REFRESH);
  assert.equal(stored.credentialVersion, 1);
  assert.equal(first.configured, true);
  assert.equal(first.secretConfigured, true);
  assert.equal(first.accessTokenConfigured, true);
  assert.equal(first.token.refreshTokenConfigured, true);
  assert.equal(first.nidMasked, "********78");
  noLeak(first, "save response");
  noLeak(audits, "audit");
  assert.equal(audits[0].action, "admin.finnotech.update");
  assert.deepEqual(audits[0].detail.changedFields.sort(), ["accessToken", "clientId", "clientSecret", "environment", "nid", "refreshToken"].sort());

  // A save without expectedVersion, or with a stale one, is a conflict (concurrent editors).
  await assert.rejects(
    settings.updateFinnotechSettings({ actorId: "a", clientId: "client-one", environment: "sandbox", services: noServices }),
    /FINNOTECH_UPDATE_CONFLICT/,
  );
  await assert.rejects(
    settings.updateFinnotechSettings({ actorId: "a", clientId: "client-one", environment: "sandbox", services: noServices, expectedVersion: 0 }),
    /FINNOTECH_UPDATE_CONFLICT/,
  );
  // Two editors racing from the same version: exactly one wins.
  const racers = await Promise.allSettled([
    settings.updateFinnotechSettings({ actorId: "a", clientId: "client-one", environment: "sandbox", smsFrom: "3001", services: noServices, expectedVersion: 1 }),
    settings.updateFinnotechSettings({ actorId: "b", clientId: "client-one", environment: "sandbox", smsFrom: "3002", services: noServices, expectedVersion: 1 }),
  ]);
  assert.equal(racers.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(racers.filter((r) => r.status === "rejected" && /CONFLICT/.test(r.reason.message)).length, 1);
  assert.equal(vault.version(CONFIG), 2);

  // Empty confidential fields keep stored values; toggle-only saves keep the credential generation.
  const keep = await settings.updateFinnotechSettings({
    actorId: "a",
    clientId: "client-one",
    environment: "sandbox",
    secret: "",
    accessToken: "",
    refreshToken: "",
    services: { ...noServices, deathStatusInquiry: true },
    expectedVersion: 2,
  });
  assert.equal(vault.get(CONFIG).clientSecret, SECRET);
  assert.equal(vault.get(CONFIG).accessToken, ACCESS);
  assert.equal(vault.get(CONFIG).credentialVersion, 1);
  assert.equal(keep.configVersion, 3);

  // Replacement of stored material needs explicit confirmation.
  await assert.rejects(
    settings.updateFinnotechSettings({ actorId: "a", clientId: "client-one", environment: "sandbox", secret: "synth-secret-rotated", services: noServices, expectedVersion: 3 }),
    /FINNOTECH_REPLACE_CONFIRMATION_REQUIRED/,
  );
  await assert.rejects(
    settings.updateFinnotechSettings({ actorId: "a", clientId: "client-two", environment: "sandbox", services: noServices, expectedVersion: 3 }),
    /FINNOTECH_REPLACE_CONFIRMATION_REQUIRED/,
  );
  assert.equal(vault.version(CONFIG), 3);
  // Validation: whitespace and control characters are refused before Vault is touched.
  await assert.rejects(
    settings.updateFinnotechSettings({ actorId: "a", clientId: "client-one", environment: "sandbox", accessToken: "has space token", services: noServices, expectedVersion: 3, replaceCredentials: true }),
    /FINNOTECH_ACCESS_TOKEN_INVALID/,
  );
  await assert.rejects(
    settings.updateFinnotechSettings({ actorId: "a", clientId: "client-one", environment: "sandbox", nid: "12", services: noServices, expectedVersion: 3 }),
    /FINNOTECH_NID_INVALID/,
  );
  await assert.rejects(
    settings.updateFinnotechSettings({ actorId: "a", clientId: "client-one", environment: "sandbox", services: { ...noServices, chaparMessaging: true }, expectedVersion: 3 }),
    /FINNOTECH_SERVICE_CONTRACT_PENDING/,
  );
  const replaced = await settings.updateFinnotechSettings({
    actorId: "a",
    clientId: "client-one",
    environment: "sandbox",
    secret: "synth-secret-rotated",
    accessToken: jwt({ iat: Math.floor(Date.now() / 1000), lifeTime: 3_600_000, scopes: ["kyc:identification-inquiry:get"] }),
    services: noServices,
    expectedVersion: 3,
    replaceCredentials: true,
  });
  assert.equal(replaced.credentialVersion, 2);
  assert.deepEqual(replaced.token.scopes, ["kyc:identification-inquiry:get"]);
  assert.equal(replaced.token.expired, false);
  assert.equal(audits[audits.length - 1].action, "admin.finnotech.replace");
  noLeak(replaced, "replace response");

  // Direct-token mode needs only environment, client ID and a token.
  const direct = await settings.updateFinnotechSettings({
    actorId: "a",
    authMode: "direct_token",
    clientId: "client-one",
    environment: "sandbox",
    services: noServices,
    expectedVersion: 4,
  });
  assert.equal(direct.authMode, "direct_token");
  assert.equal(direct.configured, true);
  // No implicit fallback: it stays off unless an Admin save turns it on.
  assert.equal(direct.clientCredentialsFallback, false);
  assert.equal(vault.get(CONFIG).clientCredentialsFallback, false);

  // Token validation is local; refresh stays refused until the wire path is approved.
  const validity = await token.validateStoredFinnotechToken();
  assert.equal(validity.present, true);
  assert.equal(validity.expired, false);
  noLeak(validity, "validity");
  await assert.rejects(token.refreshStoredFinnotechToken(), /FINNOTECH_REFRESH_UNAPPROVED/);
  assert.equal(vault.version(TOKENS), 0);

  // A rotated token for the current generation supersedes the bundle token in the view.
  vault.put(TOKENS, {
    credentialVersion: 3,
    accessToken: "synth-rotated-token",
    refreshToken: "",
    expiresAt: Date.now() - 1000,
    scopes: null,
    source: "identity_refresh",
    rotatedAt: new Date().toISOString(),
  });
  const rotatedView = await settings.getFinnotechPublicSettings();
  assert.equal(rotatedView.credentialVersion, 3);
  assert.equal(rotatedView.token.source, "rotated");
  assert.equal(rotatedView.token.expired, true);
  assert.equal(await settings.storeRotatedFinnotechToken(0, { credentialVersion: 3, accessToken: "x-loser", refreshToken: "", expiresAt: null, scopes: null, source: "admin_refresh", rotatedAt: "" }), false);

  // History lists versions with field names only; rollback restores as a new version.
  const history = await settings.listFinnotechHistory();
  assert.equal(history[0].version, 5);
  assert.equal(history[0].current, true);
  assert.deepEqual(history[0].changedFields, ["authMode"]);
  assert.equal(history[1].changedFields.includes("clientSecret"), true);
  noLeak(history, "history");
  await assert.rejects(
    settings.rollbackFinnotechSettings({ actorId: "a", version: 1, expectedVersion: 4 }),
    /FINNOTECH_UPDATE_CONFLICT/,
  );
  await assert.rejects(
    settings.rollbackFinnotechSettings({ actorId: "a", version: 9, expectedVersion: 5 }),
    /FINNOTECH_ROLLBACK_INVALID/,
  );
  const restored = await settings.rollbackFinnotechSettings({ actorId: "a", version: 1, expectedVersion: 5 });
  assert.equal(restored.configVersion, 6);
  assert.equal(restored.authMode, "client_credentials");
  assert.equal(vault.get(CONFIG).clientSecret, SECRET);
  assert.equal(vault.get(CONFIG).restoredFrom, 1);
  // A new generation: the rotated token of generation 3 no longer applies.
  assert.equal(restored.credentialVersion, 4);
  assert.equal(restored.token.source, "bundle");
  noLeak(restored, "rollback response");

  // The fallback is an explicit, audited setting; omitting it keeps the stored value.
  const fb = await settings.updateFinnotechSettings({ actorId: "a", authMode: "direct_token", clientCredentialsFallback: true, clientId: "client-one", environment: "sandbox", accessToken: jwt({ iat: Math.floor(Date.now() / 1000), lifeTime: 60_000, scopes: [] }), services: noServices, expectedVersion: 6, replaceCredentials: true });
  assert.equal(fb.clientCredentialsFallback, true);
  assert.equal(audits[audits.length - 1].detail.changedFields.includes("clientCredentialsFallback"), true);
  const kept = await settings.updateFinnotechSettings({ actorId: "a", clientId: "client-one", environment: "sandbox", services: noServices, expectedVersion: 7 });
  assert.equal(kept.clientCredentialsFallback, true);
  // All four primary credentials are stored, each replaceable on its own and never echoed.
  let v = 8;
  for (const [field, value] of [["clientId", "client-two"], ["secret", "synth-secret-four-1"], ["accessToken", "synth-access-four-1"], ["refreshToken", "synth-refresh-four-1"]]) {
    const input = { actorId: "a", clientId: vault.get(CONFIG).clientId, environment: "sandbox", services: noServices, expectedVersion: v, replaceCredentials: true };
    input[field] = value;
    const out = await settings.updateFinnotechSettings(input);
    v += 1;
    const key = { clientId: "clientId", secret: "clientSecret", accessToken: "accessToken", refreshToken: "refreshToken" }[field];
    assert.equal(vault.get(CONFIG)[key], value, `${field} stored`);
    if (field !== "clientId") assert.equal(JSON.stringify(out).includes(value), false, `${field} not echoed`);
  }
  const four = await settings.getFinnotechPublicSettings();
  assert.equal(four.clientId, "client-two");
  assert.equal(four.secretConfigured, true);
  assert.equal(four.accessTokenConfigured, true);
  assert.equal(four.token.refreshTokenConfigured, true);
  assert.equal(four.configVersion, 12);

  // Readiness: a recorded check never turns every service operational.
  const view = await settings.getFinnotechPublicSettings();
  const status = { ...view.serviceStatus.identificationInquiry, serviceEnabled: true, credentialCheck: "yes" };
  assert.equal(readiness.serviceState(status), "authenticated");
  assert.equal(readiness.serviceState({ ...status, operationalVerification: "yes" }), "operational");
  assert.equal(readiness.serviceState({ ...status, credentialCheck: "no" }), "unavailable");
  assert.equal(readiness.serviceState({ ...status, serviceEnabled: false }), "disabled");

  // Provider IP rejection (non-JSON 403) is distinguished from a refused credential.
  token.setFinnotechStaleCheck(false);
  token.setFinnotechTokenFetch(async () => ({ ok: false, status: 403, json: async () => { throw new Error("html"); } }));
  const blocked = await token.checkFinnotechCredential({ environment: "sandbox", clientId: "c", secret: "s", nid: "0012345678", scope: "kyb:company-info:get", credentialVersion: 9 });
  assert.equal(blocked.reason, "FINNOTECH_NETWORK_BLOCKED");
  assert.match(readiness.finnotechCheckMessage("FINNOTECH_NETWORK_BLOCKED"), /IP/);
  token.setFinnotechTokenFetch(async () => ({ ok: false, status: 403, json: async () => ({ status: "FAILED", error: { code: "INVALID_CLIENT" } }) }));
  const refused = await token.checkFinnotechCredential({ environment: "sandbox", clientId: "c", secret: "s", nid: "0012345678", scope: "kyb:company-info:get", credentialVersion: 10 });
  assert.equal(refused.reason, "FINNOTECH_TOKEN_REJECTED");
  token.setFinnotechTokenFetch(async () => ({ ok: false, status: 401, json: async () => ({}) }));
  const unauthorized = await token.checkFinnotechCredential({ environment: "sandbox", clientId: "c", secret: "s", nid: "0012345678", scope: "kyb:company-info:get", credentialVersion: 11 });
  assert.equal(unauthorized.reason, "FINNOTECH_TOKEN_REJECTED");
  token.setFinnotechTokenFetch(null);
  token.setFinnotechStaleCheck(true);

  // Vault outage and refused writes fail closed with Persian, value-free errors.
  vault.setDown(true);
  await assert.rejects(settings.getFinnotechPublicSettings(), /VAULT_UNAVAILABLE/);
  const outage = settings.publicFinnotechError(new Error("VAULT_UNAVAILABLE"));
  assert.equal(outage.status, 503);
  assert.match(outage.message, /Vault/);
  vault.setDown(false);
  vault.setForbidWrites(true);
  await assert.rejects(
    settings.updateFinnotechSettings({ actorId: "a", clientId: "client-two", environment: "sandbox", services: noServices, expectedVersion: 12 }),
    /VAULT_FORBIDDEN/,
  );
  vault.setForbidWrites(false);
  assert.equal(vault.version(CONFIG), 12);

  // Every Vault write carried check-and-set.
  for (const write of vault.writes) assert.equal(typeof JSON.parse(write.raw).options.cas, "number");

  await vault.close();
  settings.setFinnotechAuditWriter(null);
  console.log("finnotech-vault-settings.test.cjs: ok");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
