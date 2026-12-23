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

/**
 * Tampering is done on decoded bytes: rewriting the base64url text is not deterministic, because
 * the replacement can equal the original and the last character carries unused padding bits.
 */
function flipBit(packedToken: string, partIndex: number): string {
  const parts = packedToken.split(".");
  const bytes = Buffer.from(parts[partIndex], "base64url");
  bytes[0] ^= 0x01;
  parts[partIndex] = bytes.toString("base64url");
  const tampered = parts.join(".");
  assert.notEqual(tampered, packedToken);
  return tampered;
}

// Any change to the IV, authentication tag or ciphertext must fail AES-GCM authentication.
for (const [partIndex, name] of [[2, "iv"], [3, "tag"], [4, "ciphertext"]] as const) {
  assert.throws(() => decryptToken(flipBit(packed, partIndex), ring), `tampered ${name} must be rejected`);
}

console.log("token-cipher.test.ts ok");
