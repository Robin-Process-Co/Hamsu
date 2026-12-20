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

  const fs = require("fs");
  const os = require("os");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hamsu-finnotech-token-"));
  const settingsPath = path.join(dir, "settings.json");
  const secretPath = path.join(dir, "client-secret");
  process.env.FINNOTECH_SETTINGS_PATH = settingsPath;
  process.env.FINNOTECH_CLIENT_SECRET_PATH = secretPath;
  const settings = require("./finnotech-settings.ts");
  settings.setFinnotechAuditWriter(async () => {});
  await settings.updateFinnotechSettings({
    actorId: "actor",
    clientId: "client-one",
    nid: "0012345678",
    environment: "sandbox",
    secret: "synth-secret",
    services: {
      shahkar: false,
      smsOtp: false,
      visualKyc: false,
      companyInfo: false,
      boardMembers: false,
      authorizedSignatories: false,
      membershipMatch: false,
      identificationInquiry: false,
      ocr: false,
    },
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
    services: {
      shahkar: false,
      smsOtp: false,
      visualKyc: false,
      companyInfo: false,
      boardMembers: false,
      authorizedSignatories: false,
      membershipMatch: false,
      identificationInquiry: false,
      ocr: false,
    },
    expectedVersion: 1,
  });
  release();
  const stale = await pending;
  assert.equal(stale.credentialCheck, "failed");
  assert.equal(stale.reason, "FINNOTECH_TOKEN_STALE");
  settings.setFinnotechAuditWriter(null);
  fs.rmSync(dir, { recursive: true, force: true });

  const source = require("fs").readFileSync(path.join(__dirname, "finnotech-token.ts"), "utf8");
  assert.equal(source.includes("Refresh stays unused"), true);
  assert.equal(source.includes("grant_type: \"refresh_token\""), false);
  assert.equal(source.includes("fetch(`${FINNOTECH_HOSTS[environment]}/dev/v2/oauth2/token/refresh`"), false);

  token.setFinnotechTokenFetch(null);
  token.clearFinnotechTokenCache();
  console.log("finnotech-token.test.cjs: ok");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
