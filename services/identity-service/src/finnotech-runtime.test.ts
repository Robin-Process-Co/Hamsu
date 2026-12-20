import { strict as assert } from "assert";
import { chmodSync, mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  clearIdentityFinnotechTokenCache,
  identityFinnotechConfigured,
  identityFinnotechServiceReady,
  identityFinnotechSmsSettings,
  readIdentityFinnotechToken,
  rememberIdentityFinnotechToken,
} from "./finnotech-runtime";

async function run() {
  const dir = mkdtempSync(join(tmpdir(), "hamsu-identity-finnotech-"));
  const settingsPath = join(dir, "settings.json");
  const secretPath = join(dir, "client-secret");
  process.env.FINNOTECH_SETTINGS_PATH = settingsPath;
  process.env.FINNOTECH_CLIENT_SECRET_PATH = secretPath;
  delete process.env.FINNOTECH_CLIENT_ID;
  delete process.env.FINNOTECH_CLIENT_SECRET;

  assert.equal(await identityFinnotechConfigured(), false);

  writeFileSync(
    settingsPath,
    JSON.stringify({
      clientId: "client-one",
      nid: "0012345678",
      environment: "sandbox",
      configVersion: 2,
      credentialVersion: 1,
      smsFrom: "3000",
      templateId: "otp-1",
      services: {
        shahkar: false,
        smsOtp: true,
        visualKyc: false,
        companyInfo: false,
        boardMembers: false,
        authorizedSignatories: false,
        membershipMatch: false,
        identificationInquiry: false,
        ocr: false,
      },
      secretFingerprint: "",
    }),
    { mode: 0o640 },
  );
  chmodSync(settingsPath, 0o640);
  writeFileSync(secretPath, "synth-secret-one", { mode: 0o600 });
  chmodSync(secretPath, 0o600);

  assert.equal(await identityFinnotechConfigured(), true);
  const sms = await identityFinnotechSmsSettings();
  assert.equal(sms?.smsFrom, "3000");
  assert.equal(sms?.templateId, "otp-1");
  assert.equal(await identityFinnotechServiceReady("smsOtp"), true);
  assert.equal(await identityFinnotechServiceReady("shahkar"), false);

  chmodSync(dir, 0o555);
  assert.equal(await identityFinnotechConfigured(), true);
  chmodSync(dir, 0o700);

  rememberIdentityFinnotechToken({
    credentialVersion: 1,
    environment: "sandbox",
    scope: "facility:finnotext-otp:post",
    value: "cached-token-must-not-leak",
    expiresAt: Date.now() + 60_000,
  });
  assert.equal(
    readIdentityFinnotechToken({
      credentialVersion: 1,
      environment: "sandbox",
      scope: "facility:finnotext-otp:post",
    }),
    "cached-token-must-not-leak",
  );

  writeFileSync(
    settingsPath,
    JSON.stringify({
      clientId: "client-one",
      nid: "0012345678",
      environment: "sandbox",
      configVersion: 3,
      credentialVersion: 2,
      smsFrom: "3009",
      templateId: "otp-2",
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
    }),
    { mode: 0o640 },
  );
  chmodSync(settingsPath, 0o640);
  writeFileSync(secretPath, "synth-secret-two", { mode: 0o600 });
  chmodSync(secretPath, 0o600);

  assert.equal(await identityFinnotechServiceReady("smsOtp"), false);
  const rotated = await identityFinnotechSmsSettings();
  assert.equal(rotated?.smsFrom, "3009");
  rememberIdentityFinnotechToken({
    credentialVersion: 1,
    environment: "sandbox",
    scope: "facility:finnotext-otp:post",
    value: "stale-token",
    expiresAt: Date.now() + 60_000,
  });
  assert.equal(
    readIdentityFinnotechToken({
      credentialVersion: 1,
      environment: "sandbox",
      scope: "facility:finnotext-otp:post",
    }),
    null,
  );

  chmodSync(secretPath, 0o644);
  assert.equal(await identityFinnotechConfigured(), false);

  clearIdentityFinnotechTokenCache();
  console.log("finnotech-runtime.test.ts: ok");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
