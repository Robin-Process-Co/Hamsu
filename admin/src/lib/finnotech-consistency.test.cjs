const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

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

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hamsu-finnotech-consistency-"));
const settingsPath = path.join(dir, "settings.json");
const secretPath = path.join(dir, "client-secret");
process.env.FINNOTECH_SETTINGS_PATH = settingsPath;
process.env.FINNOTECH_CLIENT_SECRET_PATH = secretPath;
settings.setFinnotechAuditWriter(async () => {});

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

function runChild(script) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["-e", script], {
      cwd: path.join(__dirname, "../.."),
      env: {
        ...process.env,
        FINNOTECH_SETTINGS_PATH: settingsPath,
        FINNOTECH_CLIENT_SECRET_PATH: secretPath,
      },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

function writerScript(actor, patch) {
  return `
    const path = require("path");
    const { register } = require("ts-node");
    register({
      transpileOnly: true,
      compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
      project: ${JSON.stringify(path.join(__dirname, "../../tsconfig.json"))},
    });
    const settings = require(${JSON.stringify(path.join(__dirname, "finnotech-settings.ts"))});
    settings.setFinnotechAuditWriter(async () => {});
    settings.updateFinnotechSettings(${JSON.stringify(patch)}).then((view) => {
      process.stdout.write(JSON.stringify({ ok: true, configVersion: view.configVersion, smsFrom: view.smsFrom, shahkar: view.services.shahkar }));
    }).catch((err) => {
      process.stdout.write(JSON.stringify({ ok: false, code: String(err && err.message || err) }));
    });
  `;
}

(async () => {
  const saved = await settings.updateFinnotechSettings({
    actorId: "actor",
    clientId: "client-one",
    nid: "0012345678",
    environment: "sandbox",
    secret: "synth-secret-one",
    smsFrom: "3000",
    templateId: "otp-1",
    services: emptyServices,
  });

  const smsRace = await Promise.all([
    runChild(
      writerScript("sms-a", {
        actorId: "sms-a",
        clientId: "client-one",
        environment: "sandbox",
        secret: "",
        smsFrom: "3001",
        templateId: "otp-1",
        services: emptyServices,
        expectedVersion: saved.configVersion,
      }),
    ),
    runChild(
      writerScript("sms-b", {
        actorId: "sms-b",
        clientId: "client-one",
        environment: "sandbox",
        secret: "",
        smsFrom: "3002",
        templateId: "otp-1",
        services: emptyServices,
        expectedVersion: saved.configVersion,
      }),
    ),
  ]);
  const smsResults = smsRace.map((item) => JSON.parse(item.stdout || "{}"));
  assert.equal(smsResults.filter((item) => item.ok).length, 1);
  assert.equal(smsResults.filter((item) => item.code === "FINNOTECH_UPDATE_CONFLICT").length, 1);

  const afterSms = await settings.getFinnotechPublicSettings();
  const toggleRace = await Promise.all([
    runChild(
      writerScript("toggle-a", {
        actorId: "toggle-a",
        clientId: "client-one",
        environment: "sandbox",
        secret: "",
        smsFrom: afterSms.smsFrom,
        templateId: "otp-1",
        services: { ...emptyServices, shahkar: true },
        expectedVersion: afterSms.configVersion,
      }),
    ),
    runChild(
      writerScript("toggle-b", {
        actorId: "toggle-b",
        clientId: "client-one",
        environment: "sandbox",
        secret: "",
        smsFrom: afterSms.smsFrom,
        templateId: "otp-1",
        services: { ...emptyServices, visualKyc: true },
        expectedVersion: afterSms.configVersion,
      }),
    ),
  ]);
  const toggleResults = toggleRace.map((item) => JSON.parse(item.stdout || "{}"));
  assert.equal(toggleResults.filter((item) => item.ok).length, 1);
  assert.equal(toggleResults.filter((item) => item.code === "FINNOTECH_UPDATE_CONFLICT").length, 1);

  const beforeCrash = await settings.getFinnotechPublicSettings();
  const crashStage = await runChild(`
    const path = require("path");
    const { register } = require("ts-node");
    register({
      transpileOnly: true,
      compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
      project: ${JSON.stringify(path.join(__dirname, "../../tsconfig.json"))},
    });
    const settings = require(${JSON.stringify(path.join(__dirname, "finnotech-settings.ts"))});
    settings.setFinnotechAuditWriter(async () => {});
    settings.setFinnotechCrashAfterSecretStage(true);
    settings.updateFinnotechSettings({
      actorId: "crash-stage",
      clientId: "client-one",
      environment: "sandbox",
      secret: "synth-secret-crash",
      services: ${JSON.stringify(emptyServices)},
      expectedVersion: ${beforeCrash.configVersion},
    });
  `);
  assert.equal(crashStage.status, 91);
  const identityDuringStage = await runChild(`
    const path = require("path");
    const { register } = require("ts-node");
    register({
      transpileOnly: true,
      compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
      project: ${JSON.stringify(path.join(__dirname, "../../../packages/shared/tsconfig.json"))},
    });
    const shared = require(${JSON.stringify(path.join(__dirname, "../../../packages/shared/src/finnotech-config.ts"))});
    shared.loadFinnotechRuntimeConfig().then((cfg) => {
      process.stdout.write(JSON.stringify({
        configured: Boolean(cfg),
        smsFrom: cfg && cfg.smsFrom,
        credentialVersion: cfg && cfg.credentialVersion,
        fingerprintMatch: Boolean(cfg && cfg.secret),
      }));
    }).catch((err) => {
      process.stdout.write(JSON.stringify({ failedClosed: true, code: String(err && err.message || err) }));
    });
  `);
  assert.equal(identityDuringStage.status, 0, identityDuringStage.stderr);
  const duringStage = JSON.parse(identityDuringStage.stdout);
  assert.equal(duringStage.configured, true);
  assert.equal(duringStage.fingerprintMatch, true);
  const recoveredStage = await settings.loadFinnotechSecrets();
  assert.equal(recoveredStage.secret, "synth-secret-one");
  assert.equal(JSON.stringify(await settings.getFinnotechPublicSettings()).includes("synth-secret"), false);

  const beforePublishCrash = await settings.getFinnotechPublicSettings();
  const crashPublish = await runChild(`
    const path = require("path");
    const { register } = require("ts-node");
    register({
      transpileOnly: true,
      compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
      project: ${JSON.stringify(path.join(__dirname, "../../tsconfig.json"))},
    });
    const settings = require(${JSON.stringify(path.join(__dirname, "finnotech-settings.ts"))});
    settings.setFinnotechAuditWriter(async () => {});
    settings.setFinnotechCrashAfterSettingsPublish(true);
    settings.updateFinnotechSettings({
      actorId: "crash-publish",
      clientId: "client-one",
      environment: "sandbox",
      secret: "synth-secret-rotated",
      services: ${JSON.stringify(emptyServices)},
      expectedVersion: ${beforePublishCrash.configVersion},
    });
  `);
  assert.equal(crashPublish.status, 92);
  const identityDuringPublish = await runChild(`
    const path = require("path");
    const { register } = require("ts-node");
    register({
      transpileOnly: true,
      compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
      project: ${JSON.stringify(path.join(__dirname, "../../../packages/shared/tsconfig.json"))},
    });
    const shared = require(${JSON.stringify(path.join(__dirname, "../../../packages/shared/src/finnotech-config.ts"))});
    shared.loadFinnotechRuntimeConfig().then((cfg) => {
      process.stdout.write(JSON.stringify({
        configured: Boolean(cfg),
        consumed: true,
        smsFrom: cfg && cfg.smsFrom,
      }));
    }).catch((err) => {
      process.stdout.write(JSON.stringify({ failedClosed: true, code: String(err && err.message || err) }));
    });
  `);
  assert.equal(identityDuringPublish.status, 0, identityDuringPublish.stderr);
  const duringPublish = JSON.parse(identityDuringPublish.stdout);
  assert.equal(duringPublish.failedClosed, true);
  assert.equal(duringPublish.code, "FINNOTECH_CONFIG_INCONSISTENT");
  assert.equal(duringPublish.consumed, undefined);
  await assert.rejects(() => settings.loadFinnotechSecrets(), /FINNOTECH_CONFIG_INCONSISTENT/);
  await settings.recoverFinnotechPublication();
  const recoveredPublish = await settings.loadFinnotechSecrets();
  assert.equal(recoveredPublish.secret, "synth-secret-rotated");
  const publicAfter = await settings.getFinnotechPublicSettings();
  assert.equal(publicAfter.secretConfigured, true);
  assert.equal(JSON.stringify(publicAfter).includes("synth-secret-rotated"), false);

  const identity = await runChild(`
    const path = require("path");
    const { register } = require("ts-node");
    register({
      transpileOnly: true,
      compilerOptions: { module: "commonjs", moduleResolution: "node", esModuleInterop: true, skipLibCheck: true },
      project: ${JSON.stringify(path.join(__dirname, "../../../packages/shared/tsconfig.json"))},
    });
    const shared = require(${JSON.stringify(path.join(__dirname, "../../../packages/shared/src/finnotech-config.ts"))});
    shared.loadFinnotechRuntimeConfig().then((cfg) => {
      process.stdout.write(JSON.stringify({
        configured: Boolean(cfg),
        smsFrom: cfg && cfg.smsFrom,
        templateId: cfg && cfg.templateId,
        credentialVersion: cfg && cfg.credentialVersion,
        hasSecret: Boolean(cfg && cfg.secret),
      }));
    }).catch((err) => {
      console.error(err);
      process.exit(1);
    });
  `);
  assert.equal(identity.status, 0, identity.stderr);
  const consumed = JSON.parse(identity.stdout);
  assert.equal(consumed.configured, true);
  assert.equal(consumed.hasSecret, true);
  assert.equal(consumed.smsFrom, publicAfter.smsFrom);

  settings.setFinnotechAuditWriter(null);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log("finnotech-consistency.test.cjs: ok");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
