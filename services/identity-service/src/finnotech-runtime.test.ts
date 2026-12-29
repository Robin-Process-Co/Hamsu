/**
 * Identity consumption of the Admin-managed Finnotech bundle in Vault (TASK 11B).
 * A fake Vault (AppRole + KV v2 with check-and-set) stands in; values are synthetic.
 */
import { strict as assert } from "assert";
import {
  decodeFinnotechTokenClaims,
  loadFinnotechRuntimeConfig,
  storeRotatedFinnotechToken,
} from "@hamsu/shared";
import {
  clearIdentityFinnotechTokenCache,
  identityFinnotechConfigured,
  identityFinnotechServiceReady,
  identityFinnotechSmsSettings,
  readIdentityFinnotechToken,
  rememberIdentityFinnotechToken,
} from "./finnotech-runtime";
import { putFinnotechBundle, startFakeVault } from "./finnotech-fake-vault.test-helper";

function jwt(payload: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "HS256" })}.${part(payload)}.sig`;
}

async function run() {
  const vault = await startFakeVault();
  const CONFIG = "test/main/finnotech/config";
  const TOKENS = "test/main/finnotech/tokens";

  assert.equal(await identityFinnotechConfigured(), false);

  putFinnotechBundle(vault, { services: { smsOtp: true } });
  assert.equal(await identityFinnotechConfigured(), true);
  const sms = await identityFinnotechSmsSettings();
  assert.equal(sms?.smsFrom, "30001234");
  assert.equal(sms?.templateId, "tpl-1");
  assert.equal(sms?.configVersion, 1);
  assert.equal(await identityFinnotechServiceReady("smsOtp"), true);
  assert.equal(await identityFinnotechServiceReady("shahkar"), false);

  // Contract-pending services stay closed even when a toggle is stored as true.
  putFinnotechBundle(vault, { services: { smsShahkar: true, chaparMessaging: true } });
  assert.equal(await identityFinnotechServiceReady("smsShahkar"), false);
  assert.equal(await identityFinnotechServiceReady("chaparMessaging"), false);

  // Incomplete client-credentials bundle is not usable.
  putFinnotechBundle(vault, { secret: "" });
  assert.equal(await identityFinnotechConfigured(), false);

  // The caller identifier is a person's (10 digits) or a company's (11); any other length is unusable.
  for (const [nid, usable] of [["001234567", false], ["0012345678", true], ["00123456789", true], ["001234567890", false]] as const) {
    putFinnotechBundle(vault, { nid });
    assert.equal(await identityFinnotechConfigured(), usable, `${nid.length} digits`);
    if (usable) assert.equal((await loadFinnotechRuntimeConfig())?.nid, nid);
  }

  // Direct-token mode needs only environment, client ID and a token.
  putFinnotechBundle(vault, { authMode: "direct_token", secret: "", nid: "", accessToken: "synth-direct" });
  const direct = await loadFinnotechRuntimeConfig();
  assert.equal(direct?.authMode, "direct_token");
  assert.equal(direct?.token?.accessToken, "synth-direct");
  assert.equal(direct?.token?.tokensVersion, 0);

  // A rotated token for the same credential generation supersedes the bundle token.
  assert.equal(
    await storeRotatedFinnotechToken(0, {
      credentialVersion: 1,
      accessToken: "synth-rotated",
      refreshToken: "synth-refresh-2",
      expiresAt: Date.now() + 60_000,
      scopes: null,
      source: "identity_refresh",
      rotatedAt: new Date().toISOString(),
    }),
    true,
  );
  const rotated = await loadFinnotechRuntimeConfig();
  assert.equal(rotated?.token?.accessToken, "synth-rotated");
  assert.equal(rotated?.token?.tokensVersion, 1);
  // Concurrent rotation: a writer holding a stale version loses and must re-read.
  assert.equal(
    await storeRotatedFinnotechToken(0, {
      credentialVersion: 1,
      accessToken: "synth-loser",
      refreshToken: "",
      expiresAt: null,
      scopes: null,
      source: "identity_refresh",
      rotatedAt: new Date().toISOString(),
    }),
    false,
  );
  assert.equal((vault.get(TOKENS) as { accessToken: string }).accessToken, "synth-rotated");

  // Credential replacement starts a new generation: the old rotated token is ignored.
  putFinnotechBundle(vault, {
    authMode: "direct_token",
    secret: "",
    nid: "",
    accessToken: "synth-direct-2",
    credentialVersion: 2,
  });
  const replaced = await loadFinnotechRuntimeConfig();
  assert.equal(replaced?.token?.accessToken, "synth-direct-2");
  assert.equal(replaced?.token?.tokensCas, 1);
  assert.equal(replaced?.credentialVersion, 2);

  // Cached client-credential tokens from an older generation are dropped on the next read.
  rememberIdentityFinnotechToken({
    credentialVersion: 2,
    environment: "sandbox",
    scope: "facility:finnotext-otp:post",
    value: "cached-token-must-not-leak",
    expiresAt: Date.now() + 60_000,
  });
  putFinnotechBundle(vault, { credentialVersion: 3, services: { smsOtp: true } });
  assert.equal(await identityFinnotechServiceReady("smsOtp"), true);
  assert.equal(
    readIdentityFinnotechToken({ credentialVersion: 2, environment: "sandbox", scope: "facility:finnotext-otp:post" }),
    null,
  );

  // JWT claims schedule renewal: exp, or iat + lifeTime (ms), and scopes.
  assert.deepEqual(decodeFinnotechTokenClaims(jwt({ iat: 1_000, lifeTime: 5_000, scopes: ["a:b:get"] })), {
    expiresAt: 1_005_000,
    scopes: ["a:b:get"],
  });
  assert.equal(decodeFinnotechTokenClaims(jwt({ exp: 2_000 })).expiresAt, 2_000_000);
  assert.deepEqual(decodeFinnotechTokenClaims("opaque"), { expiresAt: null, scopes: null });

  // Vault outage: readiness fails closed and nothing throws to unrelated callers.
  vault.setDown(true);
  assert.equal(await identityFinnotechConfigured(), false);
  assert.equal(await identityFinnotechServiceReady("smsOtp"), false);
  assert.equal(await identityFinnotechSmsSettings(), null);
  vault.setDown(false);
  assert.equal(await identityFinnotechServiceReady("smsOtp"), true);

  // Missing AppRole files: unconfigured, not an exception.
  const roleFile = process.env.FINNOTECH_VAULT_ROLE_ID_FILE;
  process.env.FINNOTECH_VAULT_ROLE_ID_FILE = "/nonexistent/role_id";
  const { resetFinnotechVaultClient } = await import("@hamsu/shared");
  resetFinnotechVaultClient();
  assert.equal(await identityFinnotechConfigured(), false);
  process.env.FINNOTECH_VAULT_ROLE_ID_FILE = roleFile;
  resetFinnotechVaultClient();

  assert.equal(vault.version(CONFIG) > 0, true);
  clearIdentityFinnotechTokenCache();
  await vault.close();
  console.log("finnotech-runtime.test.ts: ok");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
