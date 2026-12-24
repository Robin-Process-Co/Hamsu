import { adminIssuer, decodeJwtPayload, refreshGrant } from "./admin-idp";
import { withAdminTransaction } from "./admin-db";
import { openSealed, seal } from "./crypto-box";
import type { AdminSession } from "./admin-auth-service";

/**
 * Operator tokens for command APIs (Decision D-161).
 *
 * A command API does not accept an operator named by the caller. The Admin backend exchanges
 * the operator's own server-side session token for a short token that only the target API
 * accepts (standard token exchange by the Admin Panel client), and sends it next to the
 * command client's service token. The API takes the operator from that token.
 *
 * - One helper for every command API: the caller names the audience and its scope.
 * - A sensitive command gets a new token on every call. Other commands may reuse a token
 *   for at most 60 seconds, for the same session and audience, in memory only.
 * - A token is never logged, stored, cached outside this process or returned to a browser.
 * - If the identity provider refuses the exchange, the operator may no longer act: the
 *   caller answers 401 and ends the Admin session.
 */
export class OperatorTokenRefused extends Error {
  readonly code = "OPERATOR_TOKEN_INVALID";
}
export class OperatorTokenUnavailable extends Error {
  readonly code = "OPERATOR_TOKEN_UNAVAILABLE";
}

export type OperatorTokenRequest = {
  /** The command API's audience, e.g. `hamsu-config-command`. */
  audience: string;
  /** The exchange scope that adds that audience, e.g. `hamsu-config-command-aud`. */
  scope: string;
  /** True for a sensitive command: never taken from, or put into, the reuse cache. */
  fresh: boolean;
};

const REUSE_MS = 60_000;
const cache = new Map<string, { token: string; until: number }>();

/** Test seam only. */
export function resetOperatorTokenCache(): void {
  cache.clear();
}

const expiryOf = (token: string): number => {
  try {
    const exp = decodeJwtPayload(token).exp;
    return typeof exp === "number" ? exp * 1000 : 0;
  } catch {
    return 0;
  }
};

/**
 * A usable session token other than `rejected`, renewed from the stored refresh token when
 * needed and saved sealed. Null when the identity provider no longer honours the session.
 *
 * The session row is locked meanwhile. The realm accepts a refresh token once and ends the
 * whole session when one comes back, so parallel commands must not renew at the same time:
 * the later ones wait and use the token the first one obtained.
 */
async function renewSessionToken(sessionId: string, rejected: string | null): Promise<string | null> {
  return withAdminTransaction(async (client) => {
    const { rows } = await client.query<{ access_token_ciphertext: string | null; refresh_token_ciphertext: string | null }>(
      `SELECT access_token_ciphertext, refresh_token_ciphertext FROM admin_auth_session
        WHERE session_id = $1 AND revoked_at IS NULL FOR UPDATE`,
      [sessionId],
    );
    const row = rows[0];
    if (!row) return null;
    const stored = row.access_token_ciphertext ? openSealed(row.access_token_ciphertext) : null;
    if (stored && stored !== rejected && expiryOf(stored) > Date.now() + 5_000) return stored;
    if (!row.refresh_token_ciphertext) return null;
    const grant = await refreshGrant(openSealed(row.refresh_token_ciphertext));
    if (!grant?.access_token) return null;
    await client.query(
      `UPDATE admin_auth_session SET access_token_ciphertext = $2, refresh_token_ciphertext = COALESCE($3, refresh_token_ciphertext)
        WHERE session_id = $1`,
      [sessionId, seal(grant.access_token), grant.refresh_token ? seal(grant.refresh_token) : null],
    );
    return grant.access_token;
  });
}

type ExchangeResult = { token: string } | { refused: true } | { unavailable: true };

async function exchange(subjectToken: string, request: OperatorTokenRequest): Promise<ExchangeResult> {
  const clientId = process.env.ADMIN_OIDC_CLIENT_ID || "hamsu-admin-panel";
  const clientSecret = process.env.ADMIN_OIDC_CLIENT_SECRET || "";
  let response: Response;
  try {
    response = await fetch(`${adminIssuer().replace(/\/$/, "")}/protocol/openid-connect/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      // Audience and scope go together: the identity provider refuses an exchange that names only one.
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
        client_id: clientId,
        client_secret: clientSecret,
        subject_token: subjectToken,
        subject_token_type: "urn:ietf:params:oauth:token-type:access_token",
        requested_token_type: "urn:ietf:params:oauth:token-type:access_token",
        audience: request.audience,
        scope: request.scope,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return { unavailable: true };
  }
  if (response.status >= 500) return { unavailable: true };
  if (!response.ok) return { refused: true };
  const payload = (await response.json().catch(() => null)) as { access_token?: unknown } | null;
  return payload && typeof payload.access_token === "string" && payload.access_token ? { token: payload.access_token } : { unavailable: true };
}

/**
 * The operator token for one command. Throws `OperatorTokenRefused` when the operator's
 * session cannot be exchanged, `OperatorTokenUnavailable` when the identity provider cannot
 * be reached.
 */
export async function operatorToken(session: AdminSession, request: OperatorTokenRequest): Promise<string> {
  const key = `${session.sessionId}|${request.audience}`;
  const now = Date.now();
  if (!request.fresh) {
    const hit = cache.get(key);
    if (hit && hit.until > now) return hit.token;
  }
  cache.delete(key);

  let subject = session.accessToken;
  let refreshed = false;
  // The session token is short-lived; an expired one is renewed from the session's refresh token.
  if (!subject || expiryOf(subject) <= now + 5_000) {
    subject = await renewSessionToken(session.sessionId, subject);
    refreshed = true;
    if (!subject) throw new OperatorTokenRefused("The operator session can no longer be used");
  }
  let result = await exchange(subject, request);
  if ("refused" in result && !refreshed) {
    const renewed = await renewSessionToken(session.sessionId, subject);
    if (!renewed) throw new OperatorTokenRefused("The operator session can no longer be used");
    result = await exchange(renewed, request);
  }
  if ("unavailable" in result) throw new OperatorTokenUnavailable("The identity provider is unavailable");
  if ("refused" in result) throw new OperatorTokenRefused("The identity provider refused the operator token");

  if (!request.fresh) {
    const until = Math.min(now + REUSE_MS, expiryOf(result.token) - 5_000);
    if (until > now) cache.set(key, { token: result.token, until });
    // Entries of ended sessions do not accumulate.
    if (cache.size > 500) for (const [k, v] of cache) if (v.until <= now) cache.delete(k);
  }
  return result.token;
}

/** Forgets every reusable token of a session, e.g. at sign-out. */
export function forgetOperatorTokens(sessionId: string): void {
  for (const k of cache.keys()) if (k.startsWith(`${sessionId}|`)) cache.delete(k);
}
