import { createPublicKey, createVerify } from "crypto";
import { DomainError, forbidden, unauthorized, unavailable } from "./errors";
import { adminSigningKey } from "./signing-keys";
import { isConsumerService, type ConsumerService } from "../config/registry";

/**
 * Callers of config-service. Two separate planes:
 *
 * - **Admin commands** (Decisions D-153, D-161, D-163): two tokens of the Admin realm. The
 *   service token proves which backend calls; the operator token, obtained by the Admin
 *   Panel through token exchange from the operator's own session, proves who acts. The
 *   operator is that token's subject. No header or body field can name the operator.
 *   Signatures are checked against the Admin keys delivered through Vault; this service has
 *   no network path to the Admin identity provider.
 * - **Consumer reads** (synchronization, Decision D-163): a client-credentials token of the
 *   main-plane service realm, one client per consumer.
 *
 * None of these routes is routed by Kong.
 */
type Jwk = { kty: string; kid?: string; n?: string; e?: string };
type Claims = {
  iss?: unknown; exp?: unknown; iat?: unknown; nbf?: unknown; azp?: unknown; client_id?: unknown; aud?: unknown;
  sub?: unknown; sid?: unknown; jti?: unknown; preferred_username?: unknown; realm_access?: unknown;
};

/** Clock difference tolerated between this service and the issuer. */
const SKEW_SECONDS = 30;
/** Longest life of an operator token (Decision D-161). */
const OPERATOR_TOKEN_MAX_SECONDS = 60;

const jwksCache = new Map<string, { fetchedAt: number; keys: Jwk[] }>();

async function loadJwks(url: string, refresh = false): Promise<Jwk[]> {
  const cached = jwksCache.get(url);
  if (!refresh && cached && Date.now() - cached.fetchedAt < 5 * 60 * 1000) return cached.keys;
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(5000) });
  } catch {
    throw unavailable("IDP_KEYS_UNAVAILABLE", "Token signing keys are unavailable");
  }
  if (!res.ok) throw unavailable("IDP_KEYS_UNAVAILABLE", "Token signing keys are unavailable");
  const body = (await res.json()) as { keys?: Jwk[] };
  jwksCache.set(url, { fetchedAt: Date.now(), keys: body.keys || [] });
  return body.keys || [];
}

export function resetJwksCache(): void {
  jwksCache.clear();
}

function verifyRs256(token: string, jwk: Jwk): boolean {
  const [h, p, s] = token.split(".");
  if (!h || !p || !s || !jwk.n || !jwk.e) return false;
  try {
    const key = createPublicKey({ key: { kty: "RSA", n: jwk.n, e: jwk.e }, format: "jwk" });
    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${h}.${p}`);
    verifier.end();
    return verifier.verify(key, Buffer.from(s, "base64url"));
  } catch {
    return false;
  }
}

/** Why a token was not accepted. The caller turns it into the error code of its plane. */
class TokenFault extends Error {}

type Parsed = { token: string; kid: string; claims: Claims };

/** Structure, algorithm, exact issuer and time window. The signature is checked by the caller's key source. */
function parseToken(token: string | undefined, issuer: string, now: number): Parsed {
  if (!token) throw new TokenFault("missing");
  const parts = token.split(".");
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
  // The key is the one the token names. A token without a key id is never tried against "the only key".
  if (typeof header.kid !== "string" || !header.kid) throw new TokenFault("kid");
  if (claims.iss !== issuer) throw new TokenFault("issuer");
  const seconds = now / 1000;
  if (typeof claims.exp !== "number" || claims.exp + SKEW_SECONDS <= seconds) throw new TokenFault("expired");
  if (claims.iat !== undefined && (typeof claims.iat !== "number" || claims.iat - SKEW_SECONDS > seconds)) throw new TokenFault("issued in the future");
  if (claims.nbf !== undefined && (typeof claims.nbf !== "number" || claims.nbf - SKEW_SECONDS > seconds)) throw new TokenFault("not yet valid");
  return { token, kid: header.kid, claims };
}

const bearerOf = (authorization: string | undefined) => /^Bearer\s+(.+)$/i.exec((authorization || "").trim())?.[1]?.trim();
const audiencesOf = (aud: unknown): string[] => (Array.isArray(aud) ? aud.filter((a): a is string => typeof a === "string") : typeof aud === "string" ? [aud] : []);
const isServiceAccount = (claims: Claims) => typeof claims.preferred_username === "string" && claims.preferred_username.startsWith("service-account-");

export const CONFIG_PERMISSIONS = ["config:view", "config:manage", "config:approve", "config:publish"] as const;
export type ConfigPermission = (typeof CONFIG_PERMISSIONS)[number];

/** Who runs an Admin command, taken from verified tokens only. */
export type AdminCaller = {
  /** The operator token's subject: the Admin identity provider's stable user id. */
  operatorId: string;
  /** The operator's identity-provider session. */
  sessionId: string;
  /** The command client that carried the request. */
  clientId: string;
  permission: ConfigPermission;
  /**
   * The one Super Admin (D-189, D-193): the realm role inside the verified operator token, and the statement of the
   * Admin backend that this session is its recorded single Super Admin. Either alone is not enough.
   */
  superAdmin: boolean;
  /** The operator token's id and expiry, for single use by sensitive commands. */
  tokenId: string;
  tokenExpiresAt: number;
};

export type AdminHeaders = { authorization?: string; operatorToken?: string; statedOperatorId?: unknown; permission?: unknown; statedSuperAdmin?: unknown };

function verifyAdminSignature(parsed: Parsed, now: number): boolean {
  const key = adminSigningKey(parsed.kid, now);
  return key !== null && verifyRs256(parsed.token, key);
}

/**
 * An Admin command (Decision D-161). Both tokens are required and there is no optional or
 * log-only mode.
 *
 * - Service token (`Authorization: Bearer`): Admin realm, this API's audience, an allowed
 *   command client, a service account.
 * - Operator token (`X-Admin-Operator-Token`): Admin realm, issued to the Admin Panel client
 *   by token exchange, audience exactly this API, carrying the operator's session, at most
 *   60 seconds long, never a service account.
 * - The permission the Admin backend verified must be one the route accepts.
 * - A stated operator id is not an input. If one arrives and differs from the token's
 *   subject, the command is refused.
 */
export async function requireAdminCaller(headers: AdminHeaders, accepted: readonly ConfigPermission[], now: number = Date.now()): Promise<AdminCaller> {
  const issuer = process.env.ADMIN_OIDC_ISSUER;
  const audience = process.env.CONFIG_COMMAND_AUDIENCE;
  const panel = process.env.ADMIN_PANEL_CLIENT_ID;
  const clients = (process.env.CONFIG_COMMAND_CLIENT_ID || "").split(",").map((c) => c.trim()).filter(Boolean);
  if (!issuer || !audience || !panel || clients.length === 0 || !process.env.ADMIN_SIGNING_KEYS_FILE) {
    throw unavailable("CONFIG_COMMAND_UNCONFIGURED", "Configuration command API is not configured");
  }

  const authRequired = () => new DomainError("COMMAND_AUTH_REQUIRED", "A valid command token is required", 401);
  let service: Parsed;
  try {
    service = parseToken(bearerOf(headers.authorization), issuer, now);
    if (!audiencesOf(service.claims.aud).includes(audience)) throw new TokenFault("audience");
  } catch (err) {
    if (err instanceof TokenFault) throw authRequired();
    throw err;
  }
  if (!verifyAdminSignature(service, now)) throw authRequired();
  const clientId = service.claims.azp;
  if (typeof clientId !== "string" || !clients.includes(clientId) || !isServiceAccount(service.claims)
    || (service.claims.client_id !== undefined && service.claims.client_id !== clientId)) {
    throw forbidden("COMMAND_CLIENT_REJECTED", "The calling client is not a configuration command client");
  }

  const operatorInvalid = () => new DomainError("OPERATOR_TOKEN_INVALID", "A valid operator token is required", 401);
  let operator: Parsed;
  try {
    operator = parseToken(typeof headers.operatorToken === "string" ? headers.operatorToken.trim() : undefined, issuer, now);
  } catch (err) {
    if (err instanceof TokenFault) throw operatorInvalid();
    throw err;
  }
  if (!verifyAdminSignature(operator, now)) throw operatorInvalid();
  const c = operator.claims;
  const aud = c.aud;
  const audienceExact = aud === audience || (Array.isArray(aud) && aud.length === 1 && aud[0] === audience);
  const lifetime = typeof c.exp === "number" && typeof c.iat === "number" ? c.exp - c.iat : NaN;
  if (!audienceExact || c.azp !== panel || typeof c.sub !== "string" || !c.sub || c.sub.length > 200 || typeof c.sid !== "string" || !c.sid
    || typeof c.jti !== "string" || !c.jti || c.jti.length > 200 || isServiceAccount(c) || !(lifetime > 0 && lifetime <= OPERATOR_TOKEN_MAX_SECONDS)) {
    throw operatorInvalid();
  }

  const stated = headers.statedOperatorId;
  if (stated !== undefined && stated !== c.sub) throw forbidden("OPERATOR_MISMATCH", "The stated operator is not the authenticated operator");

  const permission = headers.permission;
  if (typeof permission !== "string" || !(accepted as readonly string[]).includes(permission)) {
    throw forbidden("PERMISSION_KEY_NOT_APPROVED", "The command was not authorized with the permission it needs");
  }
  const roles = (c.realm_access as { roles?: unknown } | null | undefined)?.roles;
  const superAdmin = headers.statedSuperAdmin === "true" && Array.isArray(roles) && roles.includes("super_admin");
  return { operatorId: c.sub, sessionId: c.sid, clientId, permission: permission as ConfigPermission, superAdmin, tokenId: c.jti, tokenExpiresAt: (c.exp as number) * 1000 };
}

/** Verifies a main-plane service token: signature by the realm's own keys, exact issuer, expiry, audience. Returns the client. */
async function verifyReaderBearer(authorization: string | undefined, issuer: string, jwksUrl: string, audience: string): Promise<string> {
  let parsed: Parsed;
  try {
    parsed = parseToken(bearerOf(authorization), issuer, Date.now());
  } catch (err) {
    if (err instanceof TokenFault) throw unauthorized("A valid service token is required");
    throw err;
  }
  let jwk = (await loadJwks(jwksUrl)).find((k) => k.kid === parsed.kid);
  if (!jwk) jwk = (await loadJwks(jwksUrl, true)).find((k) => k.kid === parsed.kid);
  if (!jwk || !verifyRs256(parsed.token, jwk)) throw unauthorized("A valid service token is required");
  if (!audiencesOf(parsed.claims.aud).includes(audience)) throw forbidden("AUDIENCE_REJECTED", "Token audience is not this API");
  const azp = parsed.claims.azp;
  if (typeof azp !== "string" || !azp || (parsed.claims.client_id !== undefined && parsed.claims.client_id !== azp) || !isServiceAccount(parsed.claims)) {
    throw forbidden("CLIENT_REJECTED", "Token client is not accepted");
  }
  return azp;
}

/** Identifies the consumer service behind a synchronization request, or refuses it. */
export type ReaderAuth = (authorization: string | undefined) => Promise<ConsumerService>;

/**
 * Default reader check (Decision D-163): a client-credentials token of the main-plane service
 * realm, for the read audience, from a service account whose client is listed in
 * `CONFIG_READ_CLIENTS` as `client=service` pairs. The client decides which consumer the
 * caller is. With any value missing every reader is refused. An Admin realm token is never
 * a reader: its issuer differs.
 */
export const tokenReaderAuth: ReaderAuth = async (authorization) => {
  const issuer = process.env.CONFIG_READ_OIDC_ISSUER;
  const jwksUrl = process.env.CONFIG_READ_JWKS_URL;
  const audience = process.env.CONFIG_READ_AUDIENCE;
  const clients = new Map(
    (process.env.CONFIG_READ_CLIENTS || "")
      .split(",")
      .map((pair) => pair.split("=").map((x) => x.trim()))
      .filter((pair): pair is [string, string] => pair.length === 2 && Boolean(pair[0]) && isConsumerService(pair[1])),
  );
  if (!issuer || !jwksUrl || !audience || clients.size === 0) {
    throw unavailable("CONFIG_READ_UNCONFIGURED", "Configuration synchronization API is not configured");
  }
  const caller = await verifyReaderBearer(authorization, issuer, jwksUrl, audience);
  const service = clients.get(caller);
  if (!service) throw forbidden("CLIENT_REJECTED", "Token client is not a configuration consumer");
  return service as ConsumerService;
};

let readerAuth: ReaderAuth = tokenReaderAuth;
export const requireReader: ReaderAuth = (authorization) => readerAuth(authorization);
/** Test seam only. */
export function setReaderAuth(next: ReaderAuth | null): void {
  readerAuth = next ?? tokenReaderAuth;
}
