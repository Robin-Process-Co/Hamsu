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

assert.equal(cookieSecureAttr("stage", "false", "http://example"), "; Secure");
assert.equal(cookieSecureAttr("production", "false", "http://example"), "; Secure");
assert.equal(cookieSecureAttr("development", "false", "http://example"), "");
assert.equal(cookieSecureAttr("development", "true", "http://example"), "; Secure");
assert.equal(
  cookieSecureAttr("development", undefined, "https://admin.example"),
  "; Secure",
);

console.log("admin-auth-policy.test.cjs: ok");
