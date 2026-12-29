const assert = require("assert");
const path = require("path");

const { register } = require("ts-node");
register({
  transpileOnly: true,
  compilerOptions: {
    module: "commonjs",
    moduleResolution: "node",
    esModuleInterop: true,
    skipLibCheck: true,
  },
  project: path.join(__dirname, "../../tsconfig.json"),
});

const token = require("./finnotech-token.ts");

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

(async () => {
  // Unit section without Vault: the post-acquisition re-read is exercised later with a fake Vault.
  token.setFinnotechStaleCheck(false);
  assert.equal(token.tokenExpiryMs(3_600_000), 3_600_000);
  assert.equal(token.tokenExpiryMs(0), null);
  assert.equal(token.tokenExpiryMs("nope"), null);

  let captured = null;
  token.setFinnotechTokenFetch(async (url, init) => {
    captured = { url, init };
    return jsonResponse(200, {
      status: "DONE",
      result: {
        value: "access-token-must-not-leak",
        refreshToken: "refresh-token-must-not-leak",
        lifeTime: 3_600_000,
        scopes: ["facility:shahkar:get"],
      },
    });
  });

  const ok = await token.checkFinnotechCredential({
    environment: "sandbox",
    clientId: "client-one",
    secret: "synth-secret",
    nid: "0012345678",
    scope: "facility:shahkar:get",
    credentialVersion: 1,
  });
  assert.equal(ok.credentialCheck, "succeeded");
  assert.equal(ok.scopeEntitled, true);
  assert.match(ok.proves, /DONE/);
  assert.equal(JSON.stringify(ok).includes("access-token-must-not-leak"), false);
  assert.equal(JSON.stringify(ok).includes("refresh-token-must-not-leak"), false);
  assert.equal(captured.url, "https://sandboxapi.finnotech.ir/dev/v2/oauth2/token");
  assert.equal(captured.init.method, "POST");
  assert.equal(captured.init.headers.Authorization.startsWith("Basic "), true);
  const decoded = Buffer.from(captured.init.headers.Authorization.slice(6), "base64").toString("utf8");
  assert.equal(decoded, "client-one:synth-secret");
  const body = JSON.parse(captured.init.body);
  assert.equal(body.grant_type, "client_credentials");
  assert.equal(body.nid, "0012345678");
  assert.equal(body.scopes, "facility:shahkar:get");
  assert.equal(captured.url.includes("refresh"), false);

  token.setFinnotechTokenFetch(async () =>
    jsonResponse(200, {
      status: "DONE",
      result: { value: "tok", lifeTime: 1000, scopes: ["other:scope"] },
    }),
  );
  const missingScope = await token.checkFinnotechCredential({
    environment: "production",
    clientId: "client-one",
    secret: "synth-secret",
    nid: "0012345678",
    scope: "facility:shahkar:get",
    credentialVersion: 2,
  });
  assert.equal(missingScope.credentialCheck, "succeeded");
  assert.equal(missingScope.scopeEntitled, false);

  token.setFinnotechTokenFetch(async () =>
    jsonResponse(200, {
      status: "DONE",
      result: { value: "tok", lifeTime: 1000 },
    }),
  );
  const unknownScope = await token.checkFinnotechCredential({
    environment: "sandbox",
    clientId: "client-one",
    secret: "synth-secret",
    nid: "0012345678",
    scope: "facility:finnotext-otp:post",
    credentialVersion: 3,
  });
  assert.equal(unknownScope.scopeEntitled, "unknown");

  token.setFinnotechTokenFetch(async () => jsonResponse(401, { status: "FAILED" }));
  const rejected = await token.checkFinnotechCredential({
    environment: "sandbox",
    clientId: "client-one",
    secret: "bad",
    nid: "0012345678",
    scope: "facility:shahkar:get",
    credentialVersion: 4,
  });
  assert.equal(rejected.credentialCheck, "failed");
  assert.equal(rejected.reason, "FINNOTECH_TOKEN_REJECTED");
  // A failed check proves nothing and must not carry the sentence of a successful one.
  assert.equal(rejected.proves, null);
  assert.equal(rejected.httpStatus, undefined);

  const { finnotechFailureMessage } = require("./finnotech-readiness.ts");
  const httpFailure = async (status, json) => {
    token.setFinnotechTokenFetch(async () => ({ ok: false, status, json }));
    return token.checkFinnotechCredential({
      environment: "production",
      clientId: "client-one",
      secret: "synth-secret",
      nid: "0012345678",
      scope: "facility:shahkar:get",
      credentialVersion: 4,
    });
  };
  const refused = await httpFailure(400, async () => ({
    status: "FAILED",
    error: { code: "INVALID_SCOPE", message: "provider-text-must-not-show" },
  }));
  assert.deepEqual(refused, {
    credentialCheck: "failed",
    scopeEntitled: "unknown",
    scopes: [],
    proves: null,
    reason: "FINNOTECH_TOKEN_HTTP_FAILED",
    httpStatus: 400,
    providerCode: "INVALID_SCOPE",
  });
  assert.match(finnotechFailureMessage(refused), /وضعیت HTTP: 400\. کد خطای فین‌تک: INVALID_SCOPE$/);
  assert.equal(finnotechFailureMessage(refused).includes("چند دقیقه بعد"), false);

  // Without a readable code only the status is shown; a page instead of JSON is such a case.
  const unavailable = await httpFailure(503, async () => {
    throw new Error("not json");
  });
  assert.equal(unavailable.providerCode, null);
  assert.match(finnotechFailureMessage(unavailable), /چند دقیقه بعد.*وضعیت HTTP: 503\.$/);

  // Free text, an over-long value or an echoed request value is not an error code.
  for (const code of ["two words", "<b>x</b>", "x".repeat(65), "", 12, null, "synth-secret", "id-client-one", "nid.0012345678"]) {
    assert.equal((await httpFailure(400, async () => ({ error: { code } }))).providerCode, null, String(code));
  }

  token.setFinnotechTokenFetch(async () => ({
    ok: true,
    status: 200,
    json: async () => {
      throw new Error("bad json");
    },
  }));
  const malformed = await token.checkFinnotechCredential({
    environment: "sandbox",
    clientId: "client-one",
    secret: "synth-secret",
    nid: "0012345678",
    scope: "facility:shahkar:get",
    credentialVersion: 5,
  });
  assert.equal(malformed.credentialCheck, "failed");
  assert.equal(malformed.reason, "FINNOTECH_TOKEN_MALFORMED");

  token.setFinnotechTokenFetch(async () =>
    jsonResponse(200, { status: "DONE", result: { value: "tok", lifeTime: 0 } }),
  );
  const badExpiry = await token.checkFinnotechCredential({
    environment: "sandbox",
    clientId: "client-one",
    secret: "synth-secret",
    nid: "0012345678",
    scope: "facility:shahkar:get",
    credentialVersion: 6,
  });
  assert.equal(badExpiry.reason, "FINNOTECH_TOKEN_MALFORMED");

  // Stale check against Vault: a credential replaced mid-request invalidates the late token.
  const { startFakeVault } = require("./test-fixtures/fake-vault.cjs");
  const vault = await startFakeVault();
  token.setFinnotechStaleCheck(true);
  const settings = require("./finnotech-settings.ts");
  settings.resetFinnotechVaultClient();
  settings.setFinnotechAuditWriter(async () => {});
  const noServices = Object.fromEntries(settings.FINNOTECH_SERVICE_KEYS.map((k) => [k, false]));
  await settings.updateFinnotechSettings({
    actorId: "actor",
    clientId: "client-one",
    nid: "0012345678",
    environment: "sandbox",
    secret: "synth-secret",
    services: noServices,
  });
  let release;
  const delayed = new Promise((resolve) => {
    release = resolve;
  });
  token.setFinnotechTokenFetch(async () => {
    await delayed;
    return jsonResponse(200, {
      status: "DONE",
      result: { value: "late-token", lifeTime: 3_600_000, scopes: ["facility:shahkar:get"] },
    });
  });
  const pending = token.checkFinnotechCredential({
    environment: "sandbox",
    clientId: "client-one",
    secret: "synth-secret",
    nid: "0012345678",
    scope: "facility:shahkar:get",
    credentialVersion: 1,
  });
  await settings.updateFinnotechSettings({
    actorId: "actor",
    clientId: "client-one",
    environment: "sandbox",
    secret: "synth-secret-rotated",
    services: noServices,
    expectedVersion: 1,
    replaceCredentials: true,
  });
  release();
  const stale = await pending;
  assert.equal(stale.credentialCheck, "failed");
  assert.equal(stale.reason, "FINNOTECH_TOKEN_STALE");

  // The caller is a person (10 digits) or a company (11): kept as text, masked, and sent as saved.
  const saveCaller = async (nid) =>
    settings.updateFinnotechSettings({
      actorId: "actor",
      clientId: "client-one",
      nid,
      environment: "sandbox",
      services: noServices,
      expectedVersion: (await settings.getFinnotechPublicSettings()).configVersion,
      replaceCredentials: true,
    });
  for (const [nid, masked] of [["0012345678", "********78"], ["00123456789", "*********89"]]) {
    const saved = await saveCaller(nid);
    assert.equal(saved.nidConfigured, true);
    assert.equal(saved.nidMasked, masked);
    assert.equal(JSON.stringify(saved).includes(nid), false);
    const secrets = await settings.loadFinnotechSecrets();
    assert.equal(secrets.nid, nid);
    let sent = null;
    token.setFinnotechTokenFetch(async (_url, init) => {
      sent = JSON.parse(init.body);
      return jsonResponse(200, { status: "DONE", result: { value: "tok", lifeTime: 1000 } });
    });
    const checked = await token.checkFinnotechCredential({ ...secrets, scope: "facility:shahkar:get" });
    assert.equal(checked.credentialCheck, "succeeded");
    assert.equal(sent.nid, nid);
  }
  for (const nid of ["001234567", "001234567890", "0012345678a", "00123 45678"]) {
    await assert.rejects(saveCaller(nid), /FINNOTECH_NID_INVALID/, nid);
    assert.equal(settings.parseBundle({ nid }).nid, "", nid);
  }
  assert.equal((await settings.loadFinnotechSecrets()).nid, "00123456789");
  settings.setFinnotechAuditWriter(null);
  await vault.close();

  // Refresh goes only through the approved wire path constant; none is approved yet.
  const source = require("fs").readFileSync(path.join(__dirname, "finnotech-token.ts"), "utf8");
  assert.equal(source.includes("FINNOTECH_REFRESH_UNAPPROVED"), true);
  assert.equal(source.includes("/dev/v2/oauth2/token/refresh"), false);
  assert.equal(require("./finnotech-settings.ts").FINNOTECH_REFRESH_WIRE_PATH, null);

  token.setFinnotechTokenFetch(null);
  token.clearFinnotechTokenCache();
  console.log("finnotech-token.test.cjs: ok");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
