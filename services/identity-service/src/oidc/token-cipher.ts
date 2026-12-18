import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "crypto";

const FORMAT = "v1";

export type TokenKeyRing = {
  active: string;
  keys: Map<string, Buffer>;
};

/** Independent 32-byte keys. A passphrase is not accepted as a key. */
export function loadTokenKeyRing(env: NodeJS.ProcessEnv = process.env): TokenKeyRing {
  const keys = new Map<string, Buffer>();
  const packed = env.AUTH_TOKEN_KEYS;
  if (packed) {
    for (const part of packed.split(",")) {
      const separator = part.indexOf(":");
      if (separator <= 0) continue;
      const version = part.slice(0, separator);
      const raw = Buffer.from(part.slice(separator + 1), "base64");
      if (raw.length === 32) keys.set(version, raw);
    }
  } else if (env.AUTH_TOKEN_ENCRYPTION_KEY) {
    const raw = Buffer.from(env.AUTH_TOKEN_ENCRYPTION_KEY, "base64");
    if (raw.length === 32) keys.set("v1", raw);
  }
  const active = env.AUTH_TOKEN_ACTIVE_KEY || (keys.has("v1") ? "v1" : "");
  return { active, keys };
}

export function csrfKeyFor(ring: TokenKeyRing): Buffer {
  const key = ring.keys.get(ring.active);
  if (!key) {
    throw new Error("token key ring is empty");
  }
  return Buffer.from(
    hkdfSync("sha256", key, Buffer.from("hamsu-csrf"), Buffer.from("hamsu-session-csrf-v1"), 32),
  );
}

export function encryptToken(plaintext: string, ring: TokenKeyRing = loadTokenKeyRing()): string {
  const key = ring.keys.get(ring.active);
  if (!key || !ring.active) {
    throw new Error("active token key is missing");
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    FORMAT,
    ring.active,
    iv.toString("base64url"),
    tag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

export function decryptToken(packed: string, ring: TokenKeyRing = loadTokenKeyRing()): string {
  const [format, version, ivPart, tagPart, cipherPart] = packed.split(".");
  if (format !== FORMAT || !version || !ivPart || !tagPart || !cipherPart) {
    throw new Error("token ciphertext format rejected");
  }
  const key = ring.keys.get(version);
  if (!key) {
    throw new Error("token key version is unavailable");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivPart, "base64url"));
  decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(cipherPart, "base64url")),
    decipher.final(),
  ]);
  return plain.toString("utf8");
}

export function tokenKeysEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}
