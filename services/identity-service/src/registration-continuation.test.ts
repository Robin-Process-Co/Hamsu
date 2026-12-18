/**
 * Continuation cookie contract. No database and no raw tokens in the assertions' messages.
 */
import { strict as assert } from "assert";
import {
  isSecureRegistrationTransport,
  readContinuationCookie,
  REGISTRATION_CONTINUATION_COOKIE,
  serializeContinuationCookie,
} from "./registration-continuation";

const sample = "sample-token-not-a-secret-used-in-unit-test";
const cookie = serializeContinuationCookie(sample);

assert.equal(cookie.includes("HttpOnly"), true);
assert.equal(cookie.includes("Secure"), true);
assert.equal(cookie.includes("SameSite=Lax"), true);
assert.equal(cookie.includes("Path=/api/v1"), true);
assert.equal(readContinuationCookie(cookie.split("; ")[0]), sample);
assert.equal(readContinuationCookie(undefined), null);
assert.equal(readContinuationCookie("other=1"), null);
assert.equal(isSecureRegistrationTransport("1"), true);
assert.equal(isSecureRegistrationTransport(""), false);
assert.equal(isSecureRegistrationTransport(undefined), false);
assert.equal(cookie.includes(`${REGISTRATION_CONTINUATION_COOKIE}=`), true);

console.log("registration-continuation cookie tests passed");
