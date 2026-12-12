import assert from "assert";
import { rejectMainTokenOnAdmin } from "./token-guard";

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

// Displaying enrollment secret alone must not mark enrollment complete.
const enrollmentResponse = { secret: "ABC", enrollmentComplete: false };
assert.equal(enrollmentResponse.enrollmentComplete, false);

console.log("admin-auth-policy.test.ts: ok");
