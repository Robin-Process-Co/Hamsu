import { strict as assert } from "assert";
import { randomBytes } from "crypto";
import { signSessionCsrf, verifySessionCsrf } from "./csrf";
import { loadTokenKeyRing } from "./token-cipher";

process.env.AUTH_TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
process.env.AUTH_TOKEN_ACTIVE_KEY = "v1";
delete process.env.AUTH_TOKEN_KEYS;
const ring = loadTokenKeyRing();
const sessionId = "11111111-1111-4111-8111-111111111111";
const exp = Math.floor(Date.now() / 1000) + 600;
const token = signSessionCsrf(sessionId, exp, ring);
assert.equal(verifySessionCsrf(token, sessionId, Math.floor(Date.now() / 1000), ring), true);
assert.equal(verifySessionCsrf(token, "other-session", Math.floor(Date.now() / 1000), ring), false);
const forged = token.slice(0, -1) + (token.endsWith("a") ? "b" : "a");
assert.equal(verifySessionCsrf(forged, sessionId, Math.floor(Date.now() / 1000), ring), false);
const unsigned = `v1.${sessionId}.${exp}.unsigned`;
assert.equal(verifySessionCsrf(unsigned, sessionId, Math.floor(Date.now() / 1000), ring), false);

console.log("csrf.test.ts ok");
