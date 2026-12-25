import { readFileSync } from "fs";
import { AdminCommandError } from "./admin-command-error";

/**
 * Admin realm signing keys, delivered one way (Decision D-163).
 *
 * Shared by every service that accepts Admin commands. The exports and rules match the reader of
 * config-service, so both accept exactly the same document.
 *
 * A service never calls the Admin identity provider. A publisher in the Admin plane writes
 * the realm's public keys to Vault; Vault Agent renders them into the file named by
 * `ADMIN_SIGNING_KEYS_FILE`. The file is read at first use and every five minutes.
 *
 * - Only a higher `serial` replaces the set in use; the last good set is kept when the file
 *   is missing, unreadable or malformed.
 * - A set holding any private or symmetric key member is refused whole.
 * - An unknown `kid` causes one immediate re-read, then refusal. No other key is tried.
 * - A set published more than 24 hours ago is stale: commands are refused, because tokens
 *   cannot be checked against current keys.
 */
export type AdminSigningKey = { kty: "RSA"; kid: string; use: "sig"; alg: "RS256"; n: string; e: string };
export type AdminSigningKeySet = { serial: number; publishedAt: number; keys: AdminSigningKey[] };

export const KEY_REREAD_MS = 5 * 60 * 1000;
export const KEY_STALE_MS = 24 * 60 * 60 * 1000;
const PRIVATE_MEMBERS = ["d", "p", "q", "dp", "dq", "qi", "k"];

/** Parses the delivered document. Throws on anything that is not a clean set of public RS256 keys. */
export function parseSigningKeySet(text: string): AdminSigningKeySet {
  const doc = JSON.parse(text) as { serial?: unknown; published_at?: unknown; keys?: unknown };
  const serial = doc.serial;
  if (typeof serial !== "number" || !Number.isSafeInteger(serial) || serial < 1) throw new Error("serial");
  const publishedAt = typeof doc.published_at === "string" ? Date.parse(doc.published_at) : NaN;
  if (Number.isNaN(publishedAt)) throw new Error("published_at");
  if (!Array.isArray(doc.keys) || doc.keys.length === 0 || doc.keys.length > 20) throw new Error("keys");
  const keys = doc.keys.map((raw): AdminSigningKey => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("key");
    const key = raw as Record<string, unknown>;
    if (PRIVATE_MEMBERS.some((member) => member in key)) throw new Error("private key member");
    const text = (name: string) => (typeof key[name] === "string" && key[name] ? (key[name] as string) : "");
    if (key.kty !== "RSA" || key.alg !== "RS256" || key.use !== "sig" || !text("kid") || !text("n") || !text("e")) throw new Error("key");
    return { kty: "RSA", kid: text("kid"), use: "sig", alg: "RS256", n: text("n"), e: text("e") };
  });
  if (new Set(keys.map((k) => k.kid)).size !== keys.length) throw new Error("duplicate kid");
  return { serial, publishedAt, keys };
}

let current: AdminSigningKeySet | null = null;
let readAt = 0;
let lastMarkerAt = 0;

/** One log line per marker and five minutes; it never carries key material. */
function marker(event: string, detail: Record<string, unknown>, now: number): void {
  if (event !== "admin_signing_keys_loaded" && now - lastMarkerAt < KEY_REREAD_MS) return;
  if (event !== "admin_signing_keys_loaded") lastMarkerAt = now;
  console.log(JSON.stringify({ service: process.env.SERVICE_NAME || "unknown", event, ...detail }));
}

function reread(now: number): void {
  readAt = now;
  const file = process.env.ADMIN_SIGNING_KEYS_FILE?.trim();
  if (!file) return;
  let next: AdminSigningKeySet;
  try {
    next = parseSigningKeySet(readFileSync(file, "utf8"));
  } catch {
    marker("admin_signing_keys_unreadable", { serial: current?.serial ?? null }, now);
    return;
  }
  if (current && next.serial <= current.serial) return;
  current = next;
  marker("admin_signing_keys_loaded", { serial: next.serial, keyIds: next.keys.map((k) => k.kid) }, now);
}

/**
 * The key a token names, or a refusal. `null` means the set is usable and holds no such key;
 * the caller refuses the token. A missing or stale set refuses the command with 503.
 */
export function adminSigningKey(kid: string, now: number = Date.now()): AdminSigningKey | null {
  if (!current || now - readAt >= KEY_REREAD_MS) reread(now);
  let key = current?.keys.find((k) => k.kid === kid) ?? null;
  // At most one extra read per second, so a stream of unknown key ids cannot turn into file reads.
  if (current && !key && now - readAt >= 1000) {
    reread(now);
    key = current.keys.find((k) => k.kid === kid) ?? null;
  }
  if (!current) {
    marker("admin_signing_keys_unavailable", {}, now);
    throw new AdminCommandError("SIGNING_KEYS_STALE", "Operator signing keys are unavailable", 503);
  }
  if (now - current.publishedAt > KEY_STALE_MS) {
    marker("admin_signing_keys_stale", { serial: current.serial, publishedAt: new Date(current.publishedAt).toISOString() }, now);
    throw new AdminCommandError("SIGNING_KEYS_STALE", "Operator signing keys are stale", 503);
  }
  return key;
}

/** The set in use, for readiness and tests. */
export function signingKeyStatus(now: number = Date.now()): { serial: number | null; stale: boolean } {
  return { serial: current?.serial ?? null, stale: !current || now - current.publishedAt > KEY_STALE_MS };
}

/** Test seam only. */
export function resetAdminSigningKeys(): void {
  current = null;
  readAt = 0;
  lastMarkerAt = 0;
}
