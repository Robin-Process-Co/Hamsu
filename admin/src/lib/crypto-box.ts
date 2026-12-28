import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "crypto";

function keyBytes(): Buffer {
  const secret = process.env.ADMIN_SESSION_SECRET || "dev-admin-session-secret-change-me";
  return createHash("sha256").update(secret).digest();
}

/** Encrypt short secrets for Admin DB collocated artifacts (not a password SoR). */
export function seal(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyBytes(), iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString("base64url");
}

export function openSealed(payload: string): string {
  const buf = Buffer.from(payload, "base64url");
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", keyBytes(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

/** Recognises a value again without storing it; useless without the panel's key. */
export function keyedHash(purpose: string, value: string): string {
  return createHmac("sha256", keyBytes()).update(`${purpose}\0${value}`).digest("hex");
}

export function randomPassword(bytes = 24): string {
  return randomBytes(bytes).toString("base64url");
}
