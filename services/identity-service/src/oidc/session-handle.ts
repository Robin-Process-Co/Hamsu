import { createHash } from "node:crypto";

/**
 * Public handle for a session in the account's session list (§14.1).
 * The session id is also the opaque cookie value, so it is never sent to the browser for
 * other sessions. The handle is a one-way digest: it names a session for revocation but
 * cannot be turned back into a cookie.
 */
export function sessionHandle(sessionId: string): string {
  return createHash("sha256").update(`hamsu-session-handle:${sessionId}`).digest("base64url").slice(0, 22);
}

/** Accepts only the handle format sessionHandle produces. */
export function isSessionHandle(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{22}$/.test(value);
}
