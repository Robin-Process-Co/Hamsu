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
const token = require("./finnotech-token.ts");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hamsu-finnotech-concurrency-"));
const settingsPath = path.join(dir, "settings.json");
const secretPath = path.join(dir, "client-secret");
process.env.FINNOTECH_SETTINGS_PATH = settingsPath;
process.env.FINNOTECH_CLIENT_SECRET_PATH = secretPath;
// Writer children pause at a named gate while its file exists (see holdAtTestGate).
// Gates replace fixed sleeps so a slow child start-up cannot close a window early.
const holdDir = path.join(dir, "gates");
fs.mkdirSync(holdDir);
process.env.FINNOTECH_TEST_HOLD_DIR = holdDir;
function hold(gate) {
  fs.writeFileSync(path.join(holdDir, gate), "hold");
}
function release(gate) {
  fs.rmSync(path.join(holdDir, gate), { force: true });
}
// Upper bound for a writer child to reach its gate; not a correctness window.
const GATE_WAIT_MS = 30_000;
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

function writerPrelude() {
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
  `;
}

function startWriter(script) {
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
  const done = new Promise((resolve) => {
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
  return { child, done };
}

async function waitFor(predicate, timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("waitFor timeout");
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

  hold("after-stage");
  const secretStageWriter = startWriter(`
    ${writerPrelude()}
    settings.updateFinnotechSettings({
      actorId: "stage-writer",
      clientId: "client-one",
      environment: "sandbox",
      secret: "synth-secret-two",
      services: ${JSON.stringify(emptyServices)},
      expectedVersion: ${saved.configVersion},
    }).then((view) => {
      process.stdout.write(JSON.stringify({ ok: true, configVersion: view.configVersion }));
    }).catch((err) => {
      process.stdout.write(JSON.stringify({ ok: false, code: String(err && err.message || err) }));
    });
  `);
  await waitFor(() => fs.existsSync(`${secretPath}.next`) && fs.existsSync(`${settingsPath}.next`), GATE_WAIT_MS);
  const duringSecretStage = await settings.getFinnotechPublicSettings();
  assert.equal(duringSecretStage.clientId, "client-one");
  assert.equal(duringSecretStage.secretConfigured, true);
  assert.equal(fs.existsSync(`${secretPath}.next`), true);
  assert.equal(fs.existsSync(`${settingsPath}.next`), true);
  const secretStageLoaded = await settings.loadFinnotechSecrets();
  assert.equal(secretStageLoaded.secret, "synth-secret-one");
  release("after-stage");
  const secretStageDone = await secretStageWriter.done;
  assert.equal(secretStageDone.status, 0, secretStageDone.stderr);
  assert.equal(JSON.parse(secretStageDone.stdout).ok, true);
  assert.equal(fs.readFileSync(secretPath, "utf8"), "synth-secret-two");

  const afterSecretStage = await settings.getFinnotechPublicSettings();
  hold("after-settings-publish");
  const settingsStageWriter = startWriter(`
    ${writerPrelude()}
    settings.updateFinnotechSettings({
      actorId: "publish-writer",
      clientId: "client-one",
      environment: "sandbox",
      secret: "synth-secret-three",
      services: ${JSON.stringify(emptyServices)},
      expectedVersion: ${afterSecretStage.configVersion},
    }).then((view) => {
      process.stdout.write(JSON.stringify({ ok: true, configVersion: view.configVersion }));
    }).catch((err) => {
      process.stdout.write(JSON.stringify({ ok: false, code: String(err && err.message || err) }));
    });
  `);
  // The window opens only once the new settings are published while the secret is still staged.
  // Checking for a missing settings.next alone also matches the instant before settings staging.
  await waitFor(() => {
    if (!fs.existsSync(`${secretPath}.next`) || fs.existsSync(`${settingsPath}.next`)) return false;
    try {
      return JSON.parse(fs.readFileSync(settingsPath, "utf8")).configVersion > afterSecretStage.configVersion;
    } catch {
      return false;
    }
  }, GATE_WAIT_MS);
  await assert.rejects(() => settings.getFinnotechPublicSettings(), /FINNOTECH_CONFIG_INCONSISTENT/);
  await assert.rejects(() => settings.loadFinnotechSecrets(), /FINNOTECH_CONFIG_INCONSISTENT/);
  assert.equal(fs.existsSync(`${secretPath}.next`), true);
  release("after-settings-publish");
  const settingsStageDone = await settingsStageWriter.done;
  assert.equal(settingsStageDone.status, 0, settingsStageDone.stderr);
  assert.equal(JSON.parse(settingsStageDone.stdout).ok, true);

  const afterSettingsStage = await settings.getFinnotechPublicSettings();
  token.setFinnotechTokenFetch(async (_url, init) => {
    const decoded = Buffer.from(init.headers.Authorization.slice(6), "base64").toString("utf8");
    const secret = decoded.split(":")[1];
    return {
      ok: true,
      status: 200,
      json: async () => ({
        status: "DONE",
        result: {
          value: "tok",
          lifeTime: 3_600_000,
          scopes: ["facility:shahkar:get"],
          usedSecret: secret,
        },
      }),
    };
  });
  hold("after-stage");
  const rotateWriter = startWriter(`
    ${writerPrelude()}
    settings.updateFinnotechSettings({
      actorId: "rotate-writer",
      clientId: "client-one",
      environment: "sandbox",
      secret: "synth-secret-four",
      services: ${JSON.stringify(emptyServices)},
      expectedVersion: ${afterSettingsStage.configVersion},
    }).then((view) => {
      process.stdout.write(JSON.stringify({ ok: true, configVersion: view.configVersion }));
    }).catch((err) => {
      process.stdout.write(JSON.stringify({ ok: false, code: String(err && err.message || err) }));
    });
  `);
  await waitFor(() => fs.existsSync(`${secretPath}.next`), GATE_WAIT_MS);
  const checkLoaded = await settings.loadFinnotechSecrets();
  assert.equal(checkLoaded.secret, "synth-secret-three");
  const check = await token.checkFinnotechCredential({
    environment: checkLoaded.environment,
    clientId: checkLoaded.clientId,
    secret: checkLoaded.secret,
    nid: checkLoaded.nid,
    scope: "facility:shahkar:get",
    credentialVersion: checkLoaded.credentialVersion,
  });
  assert.equal(check.credentialCheck, "succeeded");
  assert.equal(fs.existsSync(`${secretPath}.next`), true);
  release("after-stage");
  const rotateDone = await rotateWriter.done;
  assert.equal(rotateDone.status, 0, rotateDone.stderr);
  token.setFinnotechTokenFetch(null);

  const afterRotate = await settings.getFinnotechPublicSettings();
  hold("after-stage");
  const slowWriter = startWriter(`
    ${writerPrelude()}
    settings.updateFinnotechSettings({
      actorId: "slow-writer",
      clientId: "client-one",
      environment: "sandbox",
      secret: "",
      smsFrom: "3008",
      services: ${JSON.stringify(emptyServices)},
      expectedVersion: ${afterRotate.configVersion},
    }).then((view) => {
      process.stdout.write(JSON.stringify({ ok: true, smsFrom: view.smsFrom }));
    }).catch((err) => {
      process.stdout.write(JSON.stringify({ ok: false, code: String(err && err.message || err) }));
    });
  `);
  await waitFor(() => fs.existsSync(`${settingsPath}.lock`), GATE_WAIT_MS);
  await new Promise((resolve) => setTimeout(resolve, 2100));
  const blocked = await runChild(`
    ${writerPrelude()}
    settings.updateFinnotechSettings({
      actorId: "second-writer",
      clientId: "client-one",
      environment: "sandbox",
      secret: "",
      smsFrom: "3010",
      services: ${JSON.stringify(emptyServices)},
      expectedVersion: ${afterRotate.configVersion},
    }).then((view) => {
      process.stdout.write(JSON.stringify({ ok: true, smsFrom: view.smsFrom }));
    }).catch((err) => {
      process.stdout.write(JSON.stringify({ ok: false, code: String(err && err.message || err) }));
    });
  `);
  const blockedResult = JSON.parse(blocked.stdout || "{}");
  assert.equal(blockedResult.ok, false);
  assert.equal(blockedResult.code, "FINNOTECH_UPDATE_CONFLICT");
  release("after-stage");
  const slowDone = await slowWriter.done;
  assert.equal(slowDone.status, 0, slowDone.stderr);
  assert.equal(JSON.parse(slowDone.stdout).ok, true);
  assert.equal(JSON.parse(slowDone.stdout).smsFrom, "3008");

  const liveStart = fs.readFileSync(`/proc/${process.pid}/stat`, "utf8");
  const liveClose = liveStart.lastIndexOf(")");
  const liveStarttime = liveStart.slice(liveClose + 2).trim().split(/\s+/)[19];
  fs.writeFileSync(
    `${settingsPath}.lock`,
    JSON.stringify({ pid: process.pid, token: "live-aged-lock", starttime: liveStarttime }),
    { mode: 0o600 },
  );
  const aged = Date.now() / 1000 - 5;
  fs.utimesSync(`${settingsPath}.lock`, aged, aged);
  const agedLive = await runChild(`
    ${writerPrelude()}
    settings.updateFinnotechSettings({
      actorId: "aged-live",
      clientId: "client-one",
      environment: "sandbox",
      secret: "",
      smsFrom: "3099",
      services: ${JSON.stringify(emptyServices)},
      expectedVersion: ${afterRotate.configVersion},
    }).then((view) => {
      process.stdout.write(JSON.stringify({ ok: true, smsFrom: view.smsFrom }));
    }).catch((err) => {
      process.stdout.write(JSON.stringify({ ok: false, code: String(err && err.message || err) }));
    });
  `);
  const agedLiveResult = JSON.parse(agedLive.stdout || "{}");
  assert.equal(agedLiveResult.ok, false);
  assert.equal(agedLiveResult.code, "FINNOTECH_UPDATE_CONFLICT");
  assert.equal(JSON.parse(fs.readFileSync(`${settingsPath}.lock`, "utf8")).token, "live-aged-lock");
  fs.unlinkSync(`${settingsPath}.lock`);

  const afterSlow = await settings.getFinnotechPublicSettings();
  const abandoned = {
    pid: 999999,
    token: "abandoned-lock-token",
    starttime: "1",
  };
  fs.writeFileSync(`${settingsPath}.lock`, JSON.stringify(abandoned), { mode: 0o600 });
  const recoveredUpdate = await settings.updateFinnotechSettings({
    actorId: "after-abandon",
    clientId: "client-one",
    environment: "sandbox",
    secret: "",
    smsFrom: "3011",
    services: emptyServices,
    expectedVersion: afterSlow.configVersion,
  });
  assert.equal(recoveredUpdate.smsFrom, "3011");

  fs.writeFileSync(
    `${settingsPath}.lock`,
    JSON.stringify({ pid: 999999, token: "abandoned-lock-again", starttime: "1" }),
    { mode: 0o600 },
  );
  fs.writeFileSync(
    `${settingsPath}.lock.reclaim`,
    JSON.stringify({ pid: 999998, token: "abandoned-reclaim", starttime: "1" }),
    { mode: 0o600 },
  );
  const afterAbandonedReclaim = await settings.updateFinnotechSettings({
    actorId: "after-abandoned-reclaim",
    clientId: "client-one",
    environment: "sandbox",
    secret: "",
    smsFrom: "3014",
    services: emptyServices,
    expectedVersion: recoveredUpdate.configVersion,
  });
  assert.equal(afterAbandonedReclaim.smsFrom, "3014");

  const crashPublish = await runChild(`
    ${writerPrelude()}
    settings.setFinnotechCrashAfterSettingsPublish(true);
    settings.updateFinnotechSettings({
      actorId: "crash-publish",
      clientId: "client-one",
      environment: "sandbox",
      secret: "synth-secret-five",
      services: ${JSON.stringify(emptyServices)},
      expectedVersion: ${afterAbandonedReclaim.configVersion},
    });
  `);
  assert.equal(crashPublish.status, 92);
  await assert.rejects(() => settings.loadFinnotechSecrets(), /FINNOTECH_CONFIG_INCONSISTENT/);
  const afterCrashView = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
  const afterRecovery = await settings.updateFinnotechSettings({
    actorId: "after-recovery",
    clientId: "client-one",
    environment: "sandbox",
    secret: "",
    smsFrom: "3012",
    services: emptyServices,
    expectedVersion: afterCrashView.configVersion,
  });
  assert.equal(afterRecovery.smsFrom, "3012");
  const loadedAfterRecovery = await settings.loadFinnotechSecrets();
  assert.equal(loadedAfterRecovery.secret, "synth-secret-five");

  hold("before-release");
  const releaseWriter = startWriter(`
    ${writerPrelude()}
    settings.updateFinnotechSettings({
      actorId: "release-writer",
      clientId: "client-one",
      environment: "sandbox",
      secret: "",
      smsFrom: "3013",
      services: ${JSON.stringify(emptyServices)},
      expectedVersion: ${afterRecovery.configVersion},
    }).then((view) => {
      process.stdout.write(JSON.stringify({ ok: true, smsFrom: view.smsFrom }));
    }).catch((err) => {
      process.stdout.write(JSON.stringify({ ok: false, code: String(err && err.message || err) }));
    });
  `);
  await waitFor(() => {
    try {
      return JSON.parse(fs.readFileSync(settingsPath, "utf8")).smsFrom === "3013";
    } catch {
      return false;
    }
  }, GATE_WAIT_MS);
  const newer = {
    pid: process.pid,
    token: "newer-writer-token",
    starttime: "keep",
  };
  fs.writeFileSync(`${settingsPath}.lock`, JSON.stringify(newer), { mode: 0o600 });
  release("before-release");
  const releaseDone = await releaseWriter.done;
  assert.equal(releaseDone.status, 0, releaseDone.stderr);
  assert.equal(JSON.parse(releaseDone.stdout).ok, true);
  const remaining = JSON.parse(fs.readFileSync(`${settingsPath}.lock`, "utf8"));
  assert.equal(remaining.token, "newer-writer-token");
  fs.unlinkSync(`${settingsPath}.lock`);

  await assert.rejects(
    () =>
      settings.updateFinnotechSettings({
        actorId: "stale",
        clientId: "client-one",
        environment: "sandbox",
        secret: "",
        services: emptyServices,
        expectedVersion: afterRecovery.configVersion,
      }),
    /FINNOTECH_UPDATE_CONFLICT/,
  );

  const source = fs.readFileSync(path.join(__dirname, "finnotech-settings.ts"), "utf8");
  assert.equal(source.includes("await recoverFinnotechPublication();"), false);
  assert.match(source, /async function readSecret\(\): Promise<string \| null> \{\n  const path = secretPath\(\);\n  if \(!path\) return null;\n  return readSecretFrom\(path\);/);

  settings.setFinnotechAuditWriter(null);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log("finnotech-concurrency.test.cjs: ok");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
