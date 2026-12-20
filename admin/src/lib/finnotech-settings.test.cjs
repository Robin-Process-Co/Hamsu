const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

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

const settings = require("./finnotech-settings.ts");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hamsu-finnotech-"));
const settingsDir = path.join(dir, "settings");
const secretDir = path.join(dir, "secret");
fs.mkdirSync(settingsDir);
fs.mkdirSync(secretDir);
const settingsPath = path.join(settingsDir, "settings.json");
const secretPath = path.join(secretDir, "client-secret");
process.env.FINNOTECH_SETTINGS_PATH = settingsPath;
process.env.FINNOTECH_CLIENT_SECRET_PATH = secretPath;

const audits = [];
settings.setFinnotechAuditWriter(async (entry) => {
  audits.push(entry);
});

const emptyServices = {
  shahkar: false,
  smsOtp: false,
  visualKyc: false,
  companyInfo: false,
  boardMembers: false,
  authorizedSignatories: false,
  membershipMatch: false,
  identificationInquiry: false,
  ocr: false,
};

function mode(file) {
  return fs.statSync(file).mode & 0o777;
}

(async () => {
  const missing = await settings.getFinnotechPublicSettings();
  assert.equal(missing.secretConfigured, false);
  assert.equal(missing.configured, false);
  assert.equal(Object.prototype.hasOwnProperty.call(missing, "secret"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(missing, "nid"), false);
  assert.equal(JSON.stringify(missing).includes("0012345678"), false);

  await assert.rejects(
    () =>
      settings.updateFinnotechSettings({
        actorId: "actor",
        clientId: "client-one",
        nid: "0012345678",
        environment: "sandbox",
        host: "https://evil.example",
        secret: "synth-secret-one",
        services: emptyServices,
      }),
    /FINNOTECH_HOST_INVALID/,
  );

  const saved = await settings.updateFinnotechSettings({
    actorId: "actor",
    clientId: "client-one",
    nid: "0012345678",
    environment: "sandbox",
    host: "https://sandboxapi.finnotech.ir",
    secret: "synth-secret-one",
    smsFrom: "3000",
    templateId: "otp-1",
    services: { ...emptyServices, shahkar: true },
  });
  assert.equal(saved.secretConfigured, true);
  assert.equal(saved.host, "https://sandboxapi.finnotech.ir");
  assert.equal(saved.nidMasked, "********78");
  assert.equal(saved.services.shahkar, true);
  assert.equal(saved.serviceStatus.shahkar.credentialCheck, "unknown");
  assert.equal(saved.serviceStatus.shahkar.contractEntitlement, "unknown");
  assert.equal(saved.serviceStatus.shahkar.operationalVerification, "unknown");
  assert.equal(saved.credentialCheck, "unknown");
  assert.equal(saved.operational, "unknown");
  assert.equal(JSON.stringify(saved).includes("synth-secret-one"), false);
  assert.equal(JSON.stringify(saved).includes("0012345678"), false);
  // Membership matching is pending provider confirmation of legalId: it cannot be enabled.
  assert.equal(saved.serviceStatus.membershipMatch.contractConfirmed, false);
  assert.equal(saved.serviceStatus.companyInfo.contractConfirmed, true);
  await assert.rejects(
    () =>
      settings.updateFinnotechSettings({
        actorId: "actor",
        clientId: "client-one",
        nid: "0012345678",
        environment: "sandbox",
        host: "https://sandboxapi.finnotech.ir",
        smsFrom: "3000",
        templateId: "otp-1",
        expectedVersion: saved.configVersion,
        services: { ...emptyServices, shahkar: true, membershipMatch: true },
      }),
    /FINNOTECH_SERVICE_CONTRACT_PENDING/,
  );
  assert.equal((await settings.getFinnotechPublicSettings()).configVersion, saved.configVersion);
  assert.equal(mode(secretPath), 0o600);
  assert.equal(mode(settingsPath), 0o640);
  assert.equal(fs.readFileSync(secretPath, "utf8"), "synth-secret-one");
  assert.equal(audits[0].detail.authMaterialUpdated, true);
  assert.equal(JSON.stringify(audits[0]).includes("synth-secret-one"), false);
  assert.equal(JSON.stringify(audits[0]).includes("0012345678"), false);

  const preserved = await settings.updateFinnotechSettings({
    actorId: "actor",
    clientId: "client-one",
    nid: "",
    environment: "sandbox",
    secret: "",
    smsFrom: "3000",
    templateId: "otp-1",
    services: { ...emptyServices, shahkar: true },
    expectedVersion: saved.configVersion,
  });
  assert.equal(preserved.secretConfigured, true);
  assert.equal(preserved.nidConfigured, true);
  assert.equal(fs.readFileSync(secretPath, "utf8"), "synth-secret-one");
  assert.equal(preserved.credentialVersion, saved.credentialVersion);
  assert.equal(preserved.configVersion, saved.configVersion + 1);

  await assert.rejects(
    () =>
      settings.updateFinnotechSettings({
        actorId: "actor",
        clientId: "client-one",
        environment: "sandbox",
        secret: "",
        services: emptyServices,
        expectedVersion: saved.configVersion,
      }),
    /FINNOTECH_UPDATE_CONFLICT/,
  );

  const rotated = await settings.updateFinnotechSettings({
    actorId: "actor",
    clientId: "client-one",
    environment: "production",
    host: "https://api.finnotech.ir",
    secret: "synth-secret-two",
    services: emptyServices,
    expectedVersion: preserved.configVersion,
  });
  assert.equal(rotated.host, "https://api.finnotech.ir");
  assert.equal(rotated.credentialVersion, preserved.credentialVersion + 1);
  assert.equal(rotated.configVersion, preserved.configVersion + 1);
  assert.equal(fs.readFileSync(secretPath, "utf8"), "synth-secret-two");
  const loaded = await settings.loadFinnotechSecrets();
  assert.equal(loaded.secret, "synth-secret-two");
  assert.equal(loaded.environment, "production");

  fs.chmodSync(secretPath, 0o644);
  await assert.rejects(() => settings.getFinnotechPublicSettings(), /FINNOTECH_FILE_PERMISSIONS_INVALID/);
  fs.chmodSync(secretPath, 0o600);

  const previousSecret = fs.readFileSync(secretPath, "utf8");
  settings.setFinnotechSettingsWriteFault(true);
  await assert.rejects(() =>
    settings.updateFinnotechSettings({
      actorId: "actor",
      clientId: "client-two",
      environment: "sandbox",
      secret: "synth-secret-three",
      services: emptyServices,
    }),
  );
  settings.setFinnotechSettingsWriteFault(false);
  assert.equal(fs.readFileSync(secretPath, "utf8"), previousSecret);

  const reloaded = await settings.getFinnotechPublicSettings();
  assert.equal(reloaded.clientId, "client-one");
  assert.equal(reloaded.secretConfigured, true);

  const child = spawnSync(
    process.execPath,
    [
      "-e",
      `
      const path = require("path");
      const { register } = require("ts-node");
      register({
        transpileOnly: true,
        compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
        project: ${JSON.stringify(path.join(__dirname, "../../tsconfig.json"))},
      });
      process.env.FINNOTECH_SETTINGS_PATH = ${JSON.stringify(settingsPath)};
      process.env.FINNOTECH_CLIENT_SECRET_PATH = ${JSON.stringify(secretPath)};
      const settings = require(${JSON.stringify(path.join(__dirname, "finnotech-settings.ts"))});
      settings.getFinnotechPublicSettings().then((view) => {
        process.stdout.write(JSON.stringify({
          clientId: view.clientId,
          credentialVersion: view.credentialVersion,
          configVersion: view.configVersion,
          secretConfigured: view.secretConfigured,
          host: view.host,
        }));
      }).catch((err) => {
        console.error(err);
        process.exit(1);
      });
      `,
    ],
    { encoding: "utf8", cwd: path.join(__dirname, "../..") },
  );
  assert.equal(child.status, 0, child.stderr);
  const visible = JSON.parse(child.stdout);
  assert.equal(visible.clientId, "client-one");
  assert.equal(visible.secretConfigured, true);
  assert.equal(visible.host, "https://api.finnotech.ir");

  const concurrent = await Promise.allSettled([
    settings.updateFinnotechSettings({
      actorId: "actor-a",
      clientId: "client-concurrent-a",
      environment: "production",
      secret: "",
      services: emptyServices,
      expectedVersion: visible.configVersion,
    }),
    settings.updateFinnotechSettings({
      actorId: "actor-b",
      clientId: "client-concurrent-b",
      environment: "production",
      secret: "",
      services: emptyServices,
      expectedVersion: visible.configVersion,
    }),
  ]);
  const fulfilled = concurrent.filter((item) => item.status === "fulfilled");
  const rejected = concurrent.filter((item) => item.status === "rejected");
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.match(String(rejected[0].reason), /FINNOTECH_UPDATE_CONFLICT/);

  const source = fs.readFileSync(path.join(__dirname, "finnotech-settings.ts"), "utf8");
  assert.equal(source.includes("/*turbopackIgnore: true*/"), true);

  settings.setFinnotechAuditWriter(null);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log("finnotech-settings.test.cjs: ok");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
