import { UnauthorizedException } from "@nestjs/common";
import { CSRF_COOKIE, SESSION_COOKIE, readCookie } from "./cookies";
import { verifySessionCsrf } from "./csrf";
import { originAllowed } from "./origins";

export type BrowserMutationInput = {
  cookieHeader?: string;
  csrfHeader?: string;
  origin?: string;
  referer?: string;
};

/**
 * D-134 / D-136 browser mutation proof: allowed Origin (or Referer), the opaque
 * session cookie, and a double-submitted CSRF token bound to that session.
 * Returns the session id. It does not prove the session is still active.
 */
export function assertBrowserMutation(input: BrowserMutationInput): string {
  if (!originAllowed(input.origin, input.referer)) {
    throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Origin rejected" });
  }
  const sessionId = readCookie(input.cookieHeader, SESSION_COOKIE);
  const header = input.csrfHeader;
  const cookie = readCookie(input.cookieHeader, CSRF_COOKIE);
  if (!sessionId || !header || !cookie || header !== cookie) {
    throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Session invalid" });
  }
  if (!verifySessionCsrf(header, sessionId, Math.floor(Date.now() / 1000))) {
    throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Session invalid" });
  }
  return sessionId;
}

/** Session id from the opaque cookie only. Headers never override the cookie. */
export function browserSessionId(cookieHeader?: string): string {
  const sessionId = readCookie(cookieHeader, SESSION_COOKIE);
  if (!sessionId) {
    throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Session required" });
  }
  return sessionId;
}
