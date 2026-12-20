import { strict as assert } from "assert";
import { randomBytes } from "crypto";
import { decryptToken, encryptToken, loadTokenKeyRing } from "./token-cipher";

const key = randomBytes(32).toString("base64");
process.env.AUTH_TOKEN_ENCRYPTION_KEY = key;
process.env.AUTH_TOKEN_ACTIVE_KEY = "v1";
delete process.env.AUTH_TOKEN_KEYS;

const ring = loadTokenKeyRing();
const packed = encryptToken("refresh-token-sample", ring);
assert.equal(decryptToken(packed, ring), "refresh-token-sample");
assert.equal(packed.split(".")[1], "v1");
assert.ok(!packed.includes("refresh-token-sample"));

const rotated = loadTokenKeyRing({
  AUTH_TOKEN_KEYS: `v1:${key},v2:${randomBytes(32).toString("base64")}`,
  AUTH_TOKEN_ACTIVE_KEY: "v2",
} as NodeJS.ProcessEnv);
assert.equal(decryptToken(packed, rotated), "refresh-token-sample");
const next = encryptToken("access-token-sample", rotated);
assert.equal(next.split(".")[1], "v2");

assert.throws(() => decryptToken(packed.slice(0, -2) + "aa", ring));

console.log("token-cipher.test.ts ok");
