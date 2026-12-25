import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "crypto";
import { readFileSync } from "fs";

/**
 * Encryption of operational contact data. The keys are delivered as a file by the approved
 * secret store (CONTACT_KEYS_FILE); this service creates and stores none. Without a valid
 * file every operation that needs a key fails.
 *
 * File: {"active":"v1","keys":{"v1":"<base64, 32 bytes>"},"index":"<base64, 32 bytes>"}
 * Rotation adds a key and moves `active`; old values stay readable. `index` is the key of
 * the duplicate-detection hash and does not rotate with the others.
 */
export class ContactKeysUnavailable extends Error {
  constructor() {
    super("Contact encryption keys are unavailable");
  }
}

type Keyring = { active: string; keys: Map<string, Buffer>; index: Buffer };

function keyring(): Keyring {
  const path = process.env.CONTACT_KEYS_FILE;
  if (!path) throw new ContactKeysUnavailable();
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as { active: string; keys: Record<string, string>; index: string };
    const key = (value: string) => {
      const bytes = Buffer.from(value, "base64");
      if (bytes.length !== 32) throw new ContactKeysUnavailable();
      return bytes;
    };
    const keys = new Map(Object.entries(raw.keys).map(([id, value]) => [id, key(value)]));
    if (!keys.has(raw.active)) throw new ContactKeysUnavailable();
    return { active: raw.active, keys, index: key(raw.index) };
  } catch {
    // The parse error could quote key material, so it is not passed on.
    throw new ContactKeysUnavailable();
  }
}

/** `context` binds the ciphertext to its row and column, so it cannot be moved to another. */
export function sealContact(value: string, context: string): string {
  const ring = keyring();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", ring.keys.get(ring.active)!, iv);
  cipher.setAAD(Buffer.from(context));
  const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [ring.active, iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(".");
}

export function openContact(sealed: string, context: string): string {
  const [keyId, iv, tag, data] = sealed.split(".");
  const key = keyring().keys.get(keyId);
  if (!key) throw new ContactKeysUnavailable();
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"), { authTagLength: 16 });
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
}

export function contactIndex(value: string): string {
  return createHmac("sha256", keyring().index).update(value).digest("hex");
}

/** A verification code is hashed with a key of its own, derived from `index`, and bound to one attempt. */
export function verificationCodeHash(verificationId: string, binding: string[], code: string): string {
  const key = Buffer.from(hkdfSync("sha256", keyring().index, "", "hamsu/notification/contact-code/v1", 32));
  return createHmac("sha256", key).update([verificationId, ...binding, code].join("|")).digest("hex");
}
