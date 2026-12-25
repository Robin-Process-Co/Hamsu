import { strict as assert } from "assert";
import { randomBytes } from "crypto";
import { signSessionCsrf, verifySessionCsrf } from "./csrf";
import { originAllowed } from "./origins";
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
const unsigned = `v2.${token.split(".")[1]}.${exp}.unsigned`;
assert.equal(verifySessionCsrf(unsigned, sessionId, Math.floor(Date.now() / 1000), ring), false);
// The token is readable by page script, so it must not carry the session id.
assert.equal(token.includes(sessionId), false);
assert.equal(token.startsWith("v2."), true);
// Legacy v1 tokens embedded the raw id; they are rejected even with a valid-looking shape.
const legacy = `v1.${sessionId}.${exp}.${token.split(".")[3]}`;
assert.equal(verifySessionCsrf(legacy, sessionId, Math.floor(Date.now() / 1000), ring), false);
const expired = signSessionCsrf(sessionId, Math.floor(Date.now() / 1000) - 1, ring);
assert.equal(verifySessionCsrf(expired, sessionId, Math.floor(Date.now() / 1000), ring), false);

console.log("csrf.test.ts ok");

// The same allowlist decides CORS in main.ts: the Main origin exactly, never a look-alike or Admin.
process.env.PUBLIC_APP_URL = process.env.PWA_ORIGIN = process.env.CORS_ORIGINS = "https://app-hamsu.com";
assert.equal(originAllowed("https://app-hamsu.com", undefined), true);
for (const origin of ["https://norvex407.site", "http://app-hamsu.com", "https://app-hamsu.com.example.com", "null", "*"]) {
  assert.equal(originAllowed(origin, undefined), false, origin);
}
