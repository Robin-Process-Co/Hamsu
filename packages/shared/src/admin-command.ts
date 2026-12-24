import { createPublicKey, createVerify } from "crypto";
import { AdminCommandError } from "./admin-command-error";
import { adminSigningKey } from "./admin-signing-keys";

/**
 * Who runs an Admin command (Decisions D-161, D-163).
 *
 * Every command carries two tokens of the Admin realm. The service token proves which backend
 * calls. The operator token, which the Admin backend obtains by token exchange from the
 * operator's own session, proves who acts. The operator is that token's subject. Nothing the
 * caller states can name the operator, and there is no optional or log-only mode.
 *
 * Signatures are checked against the keys delivered through Vault. No service has a network
 * path to the Admin identity provider.
 */

/** Clock difference tolerated between a service and the issuer. */
export const ADMIN_TOKEN_SKEW_SECONDS = 30;
/** Longest life of an operator token (Decision D-161). */
export const OPERATOR_TOKEN_MAX_SECONDS = 60;

type Claims = {
  iss?: unknown; exp?: unknown; iat?: unknown; nbf?: unknown; azp?: unknown; client_id?: unknown; aud?: unknown;
  sub?: unknown; sid?: unknown; jti?: unknown; preferred_username?: unknown; realm_access?: unknown;
};
type Parsed = { token: string; kid: string; claims: Claims };

/** Why a token was not accepted. Turned into the error code of its slot; the reason itself is not disclosed. */
class TokenFault extends Error {}

export type HeaderBag = Record<string, string | string[] | undefined>;

/** The API a command is addressed to. Values come from configuration; an empty one refuses every command. */
export type AdminCommandApi = { audience: string | undefined; clientIds: string | undefined };

export type AdminCommandCaller = {
  /** The operator token's subject: the Admin identity provider's stable user id. */
  operatorId: string;
  /** The operator's identity-provider session. */
  sessionId: string;
  /** The command client that carried the request. */
  clientId: string;
  /** Realm roles in the verified operator token. */
  realmRoles: string[];
  /** The operator token's id and expiry, for single use by sensitive commands. */
  tokenId: string;
  tokenExpiresAt: number;
};

/** First value of a header. A repeated header is not merged. */
export const headerValue = (headers: HeaderBag, name: string): string | undefined => {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
};

function parseToken(token: string | undefined, issuer: string, now: number): Parsed {
  const parts = (token || "").split(".");
  if (parts.length !== 3) throw new TokenFault("malformed");
  let header: { alg?: unknown; kid?: unknown };
  let claims: Claims;
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    throw new TokenFault("malformed");
  }
  if (!header || typeof header !== "object" || !claims || typeof claims !== "object") throw new TokenFault("malformed");
  if (header.alg !== "RS256") throw new TokenFault("algorithm");
  // The key is the one the token names. A token without a key id is never tried against another key.
  if (typeof header.kid !== "string" || !header.kid) throw new TokenFault("kid");
  if (claims.iss !== issuer) throw new TokenFault("issuer");
  const seconds = now / 1000;
  if (typeof claims.exp !== "number" || claims.exp + ADMIN_TOKEN_SKEW_SECONDS <= seconds) throw new TokenFault("expired");
  if (claims.iat !== undefined && (typeof claims.iat !== "number" || claims.iat - ADMIN_TOKEN_SKEW_SECONDS > seconds)) throw new TokenFault("iat");
  if (claims.nbf !== undefined && (typeof claims.nbf !== "number" || claims.nbf - ADMIN_TOKEN_SKEW_SECONDS > seconds)) throw new TokenFault("nbf");
  return { token: token as string, kid: header.kid, claims };
}

/** A missing or stale key set throws 503 here, before any answer about the token. */
function signatureValid(parsed: Parsed, now: number): boolean {
  const jwk = adminSigningKey(parsed.kid, now);
  if (!jwk) return false;
  const [h, p, s] = parsed.token.split(".");
  try {
    const key = createPublicKey({ key: { kty: "RSA", n: jwk.n, e: jwk.e }, format: "jwk" });
    return createVerify("RSA-SHA256").update(`${h}.${p}`).end().verify(key, Buffer.from(s, "base64url"));
  } catch {
    return false;
  }
}

const isServiceAccount = (claims: Claims) =>
  typeof claims.preferred_username === "string" && claims.preferred_username.startsWith("service-account-");
const boundedText = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 200;

function rolesOf(claims: Claims): string[] {
  const roles = (claims.realm_access as { roles?: unknown } | undefined)?.roles;
  return Array.isArray(roles) ? roles.filter((r): r is string => typeof r === "string") : [];
}

/**
 * Verifies both tokens of an Admin command and returns the caller, or refuses.
 * Permission and single use are separate steps: see the service's command map and
 * `consumeOperatorToken`.
 */
export function requireAdminCommandCaller(headers: HeaderBag, api: AdminCommandApi, now: number = Date.now()): AdminCommandCaller {
  const issuer = process.env.ADMIN_OIDC_ISSUER;
  const panel = process.env.ADMIN_PANEL_CLIENT_ID;
  const clients = (api.clientIds || "").split(",").map((c) => c.trim()).filter(Boolean);
  if (!issuer || !panel || !api.audience || clients.length === 0 || !process.env.ADMIN_SIGNING_KEYS_FILE) {
    throw new AdminCommandError("ADMIN_COMMAND_UNCONFIGURED", "Admin command API is not configured", 503);
  }

  const refuseService = () => new AdminCommandError("COMMAND_AUTH_REQUIRED", "A valid command token is required", 401);
  const bearer = /^Bearer\s+(\S+)$/i.exec((headerValue(headers, "authorization") || "").trim())?.[1];
  let service: Parsed;
  try {
    service = parseToken(bearer, issuer, now);
  } catch (err) {
    if (err instanceof TokenFault) throw refuseService();
    throw err;
  }
  const serviceAud = Array.isArray(service.claims.aud) ? service.claims.aud : [service.claims.aud];
  if (!serviceAud.includes(api.audience) || !signatureValid(service, now)) throw refuseService();
  const clientId = service.claims.azp;
  if (typeof clientId !== "string" || !clients.includes(clientId) || !isServiceAccount(service.claims)
    || (service.claims.client_id !== undefined && service.claims.client_id !== clientId)) {
    throw new AdminCommandError("COMMAND_CLIENT_REJECTED", "The calling client is not a command client of this API", 403);
  }

  const refuseOperator = () => new AdminCommandError("OPERATOR_TOKEN_INVALID", "A valid operator token is required", 401);
  let operator: Parsed;
  try {
    operator = parseToken(headerValue(headers, "x-admin-operator-token")?.trim(), issuer, now);
  } catch (err) {
    if (err instanceof TokenFault) throw refuseOperator();
    throw err;
  }
  if (!signatureValid(operator, now)) throw refuseOperator();
  const c = operator.claims;
  const audienceExact = c.aud === api.audience || (Array.isArray(c.aud) && c.aud.length === 1 && c.aud[0] === api.audience);
  const lifetime = typeof c.exp === "number" && typeof c.iat === "number" ? c.exp - c.iat : NaN;
  if (!audienceExact || c.azp !== panel || isServiceAccount(c) || !boundedText(c.sub) || !boundedText(c.sid) || !boundedText(c.jti)
    || !(lifetime > 0 && lifetime <= OPERATOR_TOKEN_MAX_SECONDS)) {
    throw refuseOperator();
  }

  // Not an input. A stated operator that contradicts the token is a sign of a forged or mixed-up request.
  const stated = headers["x-admin-operator-id"];
  if (stated !== undefined && stated !== c.sub) {
    throw new AdminCommandError("OPERATOR_MISMATCH", "The stated operator is not the authenticated operator", 403);
  }
  return {
    operatorId: c.sub, sessionId: c.sid, clientId, realmRoles: rolesOf(c),
    tokenId: c.jti, tokenExpiresAt: (c.exp as number) * 1000,
  };
}

/** Runs one statement and returns the number of rows it changed. */
export type OperatorTokenStore = (sql: string, params: unknown[]) => Promise<number>;

/**
 * Single use of an operator token by a sensitive command. The id is recorded, and committed,
 * before the command runs: a second request with the same token is refused, also when the
 * first one failed or is still running. The Admin backend obtains a new token for every
 * sensitive call, so a genuine retry is not affected. A store failure refuses the command.
 */
export async function consumeOperatorToken(caller: AdminCommandCaller, store: OperatorTokenStore): Promise<void> {
  // Rows outlive the token by far more than the tolerated clock difference.
  await store("DELETE FROM operator_token_use WHERE expires_at < clock_timestamp() - interval '10 minutes'", []);
  const recorded = await store(
    "INSERT INTO operator_token_use (token_id, expires_at) VALUES ($1, to_timestamp($2::double precision / 1000)) ON CONFLICT DO NOTHING",
    [caller.tokenId, caller.tokenExpiresAt],
  );
  if (recorded !== 1) throw new AdminCommandError("OPERATOR_TOKEN_REPLAYED", "This operator token was already used", 409);
}
