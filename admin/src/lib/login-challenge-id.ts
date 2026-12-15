const CHALLENGE_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Accept only canonical UUID challenge tickets (cookie or JSON body continuity). */
export function parseLoginChallengeId(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const value = raw.trim();
  if (!CHALLENGE_ID_RE.test(value)) return undefined;
  return value;
}

/**
 * Prefer the HttpOnly cookie; fall back to the JSON body id returned at password success.
 * Body continuity covers browsers/proxies that drop the short-lived Set-Cookie between steps.
 */
export function resolveLoginChallengeId(input: {
  cookieValue?: string;
  bodyValue?: unknown;
}): { challengeId?: string; source: "cookie" | "body" | "none" } {
  const fromCookie = parseLoginChallengeId(input.cookieValue);
  if (fromCookie) return { challengeId: fromCookie, source: "cookie" };
  const fromBody = parseLoginChallengeId(input.bodyValue);
  if (fromBody) return { challengeId: fromBody, source: "body" };
  return { source: "none" };
}
