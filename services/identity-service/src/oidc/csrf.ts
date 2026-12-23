import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { csrfKeyFor, loadTokenKeyRing, type TokenKeyRing } from "./token-cipher";

/**
 * Token format `v2.<binding>.<exp>.<sig>`.
 *
 * The CSRF cookie is readable by page script (double-submit), so it must not
 * carry the session id: `binding` is a keyed one-way MAC of the session id.
 * Legacy `v1` tokens embedded the raw id and are rejected (fail closed);
 * `GET /api/v1/auth/session` re-issues the cookie so live sessions migrate.
 */
const PREFIX = "v2";
const BINDING_LENGTH = 22;

function sessionBinding(sessionId: string, key: Buffer): string {
  return createHmac("sha256", key)
    .update(`hamsu-csrf-binding:${sessionId}`)
    .digest("base64url")
    .slice(0, BINDING_LENGTH);
}

function sign(payload: string, key: Buffer): string {
  return createHmac("sha256", key).update(payload).digest("base64url");
}

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function signSessionCsrf(
  sessionId: string,
  expiresAtEpochSeconds: number,
  ring: TokenKeyRing = loadTokenKeyRing(),
): string {
  const key = csrfKeyFor(ring);
  const payload = `${PREFIX}.${sessionBinding(sessionId, key)}.${expiresAtEpochSeconds}`;
  return `${payload}.${sign(payload, key)}`;
}

export function verifySessionCsrf(
  token: string,
  sessionId: string,
  nowEpochSeconds: number,
  ring: TokenKeyRing = loadTokenKeyRing(),
): boolean {
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== PREFIX) return false;
  const expiresAt = Number(parts[2]);
  if (!Number.isFinite(expiresAt) || expiresAt <= nowEpochSeconds) return false;
  const key = csrfKeyFor(ring);
  if (!sameText(parts[1], sessionBinding(sessionId, key))) return false;
  return sameText(parts[3], sign(`${parts[0]}.${parts[1]}.${parts[2]}`, key));
}

export function newOpaqueId(): string {
  return randomBytes(32).toString("base64url");
}
