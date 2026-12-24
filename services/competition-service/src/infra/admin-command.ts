import { createPublicKey, createVerify } from "crypto";
import { badRequest, forbidden, unauthorized, unavailable } from "./errors";

/**
 * Internal marketplace command caller.
 *
 * Follows the architecture of the D-141 KYC command (a dedicated Admin IdP client calls an
 * internal API after the Admin backend checked the operator's current permission), with
 * its own client and audience. No KYC credential, audience or grant is accepted here.
 *
 * These routes live under `/internal/marketplace`, which Kong does not route.
 */
type Jwk = { kty: string; kid?: string; n?: string; e?: string };
type Claims = {
  iss?: string;
  exp?: number;
  azp?: string;
  client_id?: string;
  aud?: string | string[];
};

let jwksCache: { fetchedAt: number; keys: Jwk[] } | null = null;

async function loadJwks(url: string): Promise<Jwk[]> {
  if (jwksCache && Date.now() - jwksCache.fetchedAt < 5 * 60 * 1000) return jwksCache.keys;
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(5000) });
  } catch {
    throw unavailable("ADMIN_JWKS_UNAVAILABLE", "Admin IdP keys are unavailable");
  }
  if (!res.ok) throw unavailable("ADMIN_JWKS_UNAVAILABLE", "Admin IdP keys are unavailable");
  const body = (await res.json()) as { keys?: Jwk[] };
  jwksCache = { fetchedAt: Date.now(), keys: body.keys || [] };
  return jwksCache.keys;
}

export function resetJwksCache(): void {
  jwksCache = null;
}

function verifyRs256(token: string, jwk: Jwk): boolean {
  const [h, p, s] = token.split(".");
  if (!h || !p || !s || !jwk.n || !jwk.e) return false;
  const key = createPublicKey({ key: { kty: "RSA", n: jwk.n, e: jwk.e }, format: "jwk" });
  const verifier = createVerify("RSA-SHA256");
  verifier.update(`${h}.${p}`);
  verifier.end();
  return verifier.verify(key, Buffer.from(s, "base64url"));
}

/** Verifies signature, issuer, expiry, client and audience. Anything missing is a refusal. */
export async function requireMarketCommandCaller(authorization: string | undefined): Promise<void> {
  const issuer = process.env.ADMIN_OIDC_ISSUER?.replace(/\/$/, "");
  const jwksUrl = process.env.ADMIN_OIDC_JWKS_URL;
  const client = process.env.MARKET_COMMAND_CLIENT_ID;
  const audience = process.env.MARKET_COMMAND_AUDIENCE;
  if (!issuer || !jwksUrl || !client || !audience) {
    throw unavailable("MARKET_COMMAND_UNCONFIGURED", "Marketplace command API is not configured");
  }
  const token = /^Bearer\s+(.+)$/i.exec((authorization || "").trim())?.[1]?.trim();
  if (!token) throw unauthorized("Command bearer required");
  const parts = token.split(".");
  if (parts.length !== 3) throw unauthorized("Malformed token");

  let header: { alg?: string; kid?: string };
  let claims: Claims;
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    throw unauthorized("Malformed token");
  }
  if (header.alg !== "RS256") throw unauthorized("Unsupported token algorithm");
  if ((claims.iss || "").replace(/\/$/, "") !== issuer) throw unauthorized("Token issuer is not the Admin IdP");
  if (!claims.exp || claims.exp * 1000 <= Date.now()) throw unauthorized("Token expired");

  const keys = await loadJwks(jwksUrl);
  const jwk = header.kid ? keys.find((k) => k.kid === header.kid) : keys.length === 1 ? keys[0] : undefined;
  if (!jwk || !verifyRs256(token, jwk)) throw unauthorized("Token signature verification failed");

  const audiences = Array.isArray(claims.aud) ? claims.aud : claims.aud ? [claims.aud] : [];
  if (!audiences.includes(audience)) {
    throw forbidden("MARKET_COMMAND_AUDIENCE_REJECTED", "Token audience is not the marketplace command API");
  }
  if (claims.azp !== client || (claims.client_id && claims.client_id !== client)) {
    throw forbidden("MARKET_COMMAND_CLIENT_REJECTED", "Token client is not the marketplace command client");
  }
}

/**
 * Permission Catalog keys (rbac.md §15) that already exist for marketplace commands.
 * A command absent from this map has no approved key.
 */
const APPROVED_KEYS: Record<string, string> = {
  "opportunity.cancel": "opportunity:cancel",
};

/**
 * The Admin backend states which permission it verified for the operator. The service
 * accepts the command only when that is the approved key for this command.
 *
 * Commands whose key is still OPEN are refused for everyone. A key becomes usable only
 * through a recorded owner decision and a change to the map above: no environment variable,
 * header or stored value can add one or move a command to another key.
 */
export function requireCommandPermission(command: string, statedPermission: unknown): string {
  const required = Object.prototype.hasOwnProperty.call(APPROVED_KEYS, command) ? APPROVED_KEYS[command] : undefined;
  if (!required) {
    throw forbidden("PERMISSION_KEY_NOT_APPROVED", "No approved permission exists for this command");
  }
  if (statedPermission !== required) {
    throw forbidden("COMMAND_PERMISSION_REJECTED", "Command was not authorized with the required permission");
  }
  return required;
}

/**
 * Decision D-168: the withdrawal of a payment confirmation belongs to the singleton Super
 * Admin alone. It is not a Permission Catalog key and cannot be granted or delegated, so it
 * is not in the map above. The Admin backend confirms that the signed-in operator is the
 * current singleton and states exactly this authority; a permission key in its place is
 * refused.
 */
export const SUPER_ADMIN_AUTHORITY = "super_admin_singleton";

export function requireSuperAdminAuthority(statedAuthority: unknown, statedPermission: unknown): void {
  if (statedPermission !== undefined) {
    throw forbidden("SUPER_ADMIN_REQUIRED", "This command is not available through a permission key");
  }
  if (statedAuthority !== SUPER_ADMIN_AUTHORITY) {
    throw forbidden("SUPER_ADMIN_REQUIRED", "Only the singleton Super Admin may run this command");
  }
}

export function requireOperatorId(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 200) {
    throw forbidden("COMMAND_OPERATOR_MISSING", "Command carries no operator");
  }
  return value.trim();
}

export function requireReason(value: unknown): string {
  const reason = typeof value === "string" ? value.trim() : "";
  if (reason.length < 3 || reason.length > 2000) {
    throw badRequest("REASON_REQUIRED", "A recorded reason is required");
  }
  return reason;
}
