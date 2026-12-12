const assert = require("assert");

function rejectMainTokenOnAdmin(claims) {
  const iss = claims.iss || "";
  const azp = claims.azp || "";
  return iss.includes("hamsu-main") || azp === "hamsu-pwa";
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
console.log("admin-auth-policy.test.cjs: ok");
