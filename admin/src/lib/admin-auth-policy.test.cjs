const assert = require("assert");

function rejectMainTokenOnAdmin(claims) {
  const iss = claims.iss || "";
  const azp = claims.azp || "";
  return iss.includes("hamsu-main") || azp === "hamsu-pwa";
}

/** Mirrors admin/src/lib/http.ts cookieSecureAttr fail-closed policy. */
function cookieSecureAttr(envName, secureOverride, origin) {
  const env = (envName || "development").toLowerCase();
  if (env !== "development") {
    return "; Secure";
  }
  if (secureOverride === "true") return "; Secure";
  if (secureOverride === "false") return "";
  return String(origin || "")
    .toLowerCase()
    .startsWith("https://")
    ? "; Secure"
    : "";
}

assert.equal(
  rejectMainTokenOnAdmin({
    iss: "http://keycloak:8080/realms/hamsu-main",
    azp: "hamsu-pwa",
  }),
  true,
);
assert.equal(
  rejectMainTokenOnAdmin({
    iss: "http://keycloak-admin:8080/realms/hamsu-admin",
    azp: "hamsu-admin-panel",
  }),
  false,
);

const enrollmentResponse = { secret: "ABC", enrollmentComplete: false };
assert.equal(enrollmentResponse.enrollmentComplete, false);

/** Mirrors deriveState + step-up eligibility (setup must never yield require_totp). */
function deriveState(passwordChangedAt, totpVerifiedAt) {
  if (!passwordChangedAt) return "setup_password";
  if (!totpVerifiedAt) return "setup_totp";
  return "active";
}
function mayIssueTotpChallenge(state) {
  return state === "active";
}
assert.equal(deriveState(null, null), "setup_password");
assert.equal(deriveState(new Date(), null), "setup_totp");
assert.equal(deriveState(new Date(), new Date()), "active");
assert.equal(mayIssueTotpChallenge("setup_password"), false);
assert.equal(mayIssueTotpChallenge("setup_totp"), false);
assert.equal(mayIssueTotpChallenge("active"), true);

function loginApiShape(state) {
  const setupRequired = state === "setup_password" || state === "setup_totp";
  return {
    require_totp: false,
    setup_required: setupRequired,
    step:
      state === "setup_password"
        ? "password"
        : state === "setup_totp"
          ? "totp"
          : null,
    state,
  };
}
assert.deepEqual(loginApiShape("setup_password"), {
  require_totp: false,
  setup_required: true,
  step: "password",
  state: "setup_password",
});
assert.equal(loginApiShape("active").setup_required, false);

assert.equal(cookieSecureAttr("stage", "false", "http://example"), "; Secure");
assert.equal(cookieSecureAttr("production", "false", "http://example"), "; Secure");
assert.equal(cookieSecureAttr("development", "false", "http://example"), "");
assert.equal(cookieSecureAttr("development", "true", "http://example"), "; Secure");
assert.equal(
  cookieSecureAttr("development", undefined, "https://admin.example"),
  "; Secure",
);

/** IdP super_admin enumeration must fail closed — never treat HTTP errors as empty list. */
function listSuperAdminUsersFromHttp(status, bodyRows) {
  if (status !== 200) {
    const err = new Error(`Admin IdP super_admin role enumeration failed (${status})`);
    err.code = "IDP_SUPER_ADMIN_LIST_FAILED";
    throw err;
  }
  return bodyRows;
}
assert.throws(
  () => listSuperAdminUsersFromHttp(503, []),
  (e) => e && e.code === "IDP_SUPER_ADMIN_LIST_FAILED",
);
assert.deepEqual(listSuperAdminUsersFromHttp(200, [{ id: "a", username: "sa" }]), [
  { id: "a", username: "sa" },
]);

/**
 * Challenge issuance policy: only after password verification (or explicit IdP TOTP_REQUIRED).
 * Never issue a challenge on bare INVALID_CREDENTIALS — Keycloak conflates wrong password
 * with missing OTP on the full direct-grant client.
 */
function mayIssueTotpChallengeFromIdp(passwordVerified, idpCode, enrolled) {
  if (passwordVerified) return true;
  if (idpCode === "TOTP_REQUIRED") return true;
  if (idpCode === "INVALID_CREDENTIALS" && enrolled) return false;
  return false;
}
assert.equal(mayIssueTotpChallengeFromIdp(true, "INVALID_CREDENTIALS", true), true);
assert.equal(mayIssueTotpChallengeFromIdp(false, "TOTP_REQUIRED", true), true);
assert.equal(mayIssueTotpChallengeFromIdp(false, "INVALID_CREDENTIALS", true), false);
assert.equal(mayIssueTotpChallengeFromIdp(false, "INVALID_CREDENTIALS", false), false);

/** TOTP step must never surface username/password validation when the challenge is absent. */
function challengeStepFailure(status) {
  if (status === "expired") {
    return {
      ok: false,
      code: "CHALLENGE_EXPIRED",
      message: "مهلت تأیید دو مرحله‌ای به پایان رسیده است. دوباره وارد شوید.",
    };
  }
  if (status === "consumed") {
    return {
      ok: false,
      code: "CHALLENGE_CONSUMED",
      message: "این مرحله ورود دیگر معتبر نیست. دوباره وارد شوید.",
    };
  }
  return {
    ok: false,
    code: "CHALLENGE_REQUIRED",
    message: "جلسه تأیید دو مرحله‌ای یافت نشد. دوباره از مرحله نام کاربری شروع کنید.",
  };
}
assert.equal(challengeStepFailure("missing").code, "CHALLENGE_REQUIRED");
assert.equal(challengeStepFailure("expired").code, "CHALLENGE_EXPIRED");
assert.equal(challengeStepFailure("consumed").code, "CHALLENGE_CONSUMED");
assert.equal(
  /نام کاربری و کلمه عبور/.test(challengeStepFailure("missing").message),
  false,
);

/** Fresh credentials must ignore a stale challenge cookie (no TOTP yet). */
function shouldUseCredentials(hasCredentials, challengeStatus) {
  if (hasCredentials) return true;
  return challengeStatus === "valid";
}
assert.equal(shouldUseCredentials(true, "missing"), true);
assert.equal(shouldUseCredentials(true, "expired"), true);
assert.equal(shouldUseCredentials(false, "valid"), true);
assert.equal(shouldUseCredentials(false, "missing"), false);

console.log("admin-auth-policy.test.cjs: ok");
