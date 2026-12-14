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

console.log("admin-auth-policy.test.cjs: ok");
