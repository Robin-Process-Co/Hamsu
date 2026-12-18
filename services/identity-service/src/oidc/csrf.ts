import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { csrfKeyFor, loadTokenKeyRing, type TokenKeyRing } from "./token-cipher";

const PREFIX = "v1";

export function signSessionCsrf(
  sessionId: string,
  expiresAtEpochSeconds: number,
  ring: TokenKeyRing = loadTokenKeyRing(),
): string {
  const payload = `${PREFIX}.${sessionId}.${expiresAtEpochSeconds}`;
  const sig = createHmac("sha256", csrfKeyFor(ring)).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifySessionCsrf(
  token: string,
  sessionId: string,
  nowEpochSeconds: number,
  ring: TokenKeyRing = loadTokenKeyRing(),
): boolean {
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== PREFIX || parts[1] !== sessionId) return false;
  const expiresAt = Number(parts[2]);
  if (!Number.isFinite(expiresAt) || expiresAt <= nowEpochSeconds) return false;
  const payload = `${parts[0]}.${parts[1]}.${parts[2]}`;
  const expected = createHmac("sha256", csrfKeyFor(ring)).update(payload).digest("base64url");
  const actual = Buffer.from(parts[3]);
  const wanted = Buffer.from(expected);
  return actual.length === wanted.length && timingSafeEqual(actual, wanted);
}

export function newOpaqueId(): string {
  return randomBytes(32).toString("base64url");
}
