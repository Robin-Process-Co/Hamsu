import { createPublicKey, createVerify } from "crypto";
import { forbidden, unauthorized, unavailable } from "./errors";
import { isConsumerService, type ConsumerService } from "../config/registry";

/**
 * Callers of config-service (Decision D-153). Two separate planes:
 *
 * - Admin commands (publication and Admin reads): a dedicated Admin IdP client and audience,
 *   after the Admin backend checked the operator's permission. Pattern of the marketplace
 *   command client; no credential, audience or grant is shared with it or with KYC.
 * - Consumer reads (synchronization): a main-plane service credential. Its source is not
 *   decided yet, so the check sits behind `ReaderAuth` and refuses every caller until it is
 *   configured.
 *
 * None of these routes is routed by Kong.
 */
type Jwk = { kty: string; kid?: string; n?: string; e?: string };
type Claims = { iss?: string; exp?: number; azp?: string; client_id?: string; aud?: string | string[] };

const jwksCache = new Map<string, { fetchedAt: number; keys: Jwk[] }>();

async function loadJwks(url: string): Promise<Jwk[]> {
  const cached = jwksCache.get(url);
  if (cached && Date.now() - cached.fetchedAt < 5 * 60 * 1000) return cached.keys;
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
  const key = createPublicKey({ key: { kty: "RSA", n: jwk.n, e: jwk.e }, format: "jwk" });
  const verifier = createVerify("RSA-SHA256");
  verifier.update(`${h}.${p}`);
  verifier.end();
  return verifier.verify(key, Buffer.from(s, "base64url"));
}

/** Verifies signature, issuer, expiry and audience; returns the calling client. */
async function verifyBearer(authorization: string | undefined, issuer: string, jwksUrl: string, audience: string): Promise<string> {
  const token = /^Bearer\s+(.+)$/i.exec((authorization || "").trim())?.[1]?.trim();
  if (!token) throw unauthorized("Bearer token required");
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
  if ((claims.iss || "").replace(/\/$/, "") !== issuer.replace(/\/$/, "")) throw unauthorized("Token issuer is not accepted");
  if (!claims.exp || claims.exp * 1000 <= Date.now()) throw unauthorized("Token expired");
  const keys = await loadJwks(jwksUrl);
  const jwk = header.kid ? keys.find((k) => k.kid === header.kid) : keys.length === 1 ? keys[0] : undefined;
  if (!jwk || !verifyRs256(token, jwk)) throw unauthorized("Token signature verification failed");
  const audiences = Array.isArray(claims.aud) ? claims.aud : claims.aud ? [claims.aud] : [];
  if (!audiences.includes(audience)) throw forbidden("AUDIENCE_REJECTED", "Token audience is not this API");
  if (!claims.azp || (claims.client_id && claims.client_id !== claims.azp)) throw forbidden("CLIENT_REJECTED", "Token client is not accepted");
  return claims.azp;
}

export const CONFIG_PERMISSIONS = ["config:view", "config:manage", "config:approve", "config:publish"] as const;
export type ConfigPermission = (typeof CONFIG_PERMISSIONS)[number];

export type AdminCaller = { operatorId: string; permission: ConfigPermission };

/**
 * An Admin command: the dedicated client's token, the operator the Admin backend
 * authenticated, and the permission it verified for that operator. The command is accepted
 * only when that permission is one of `accepted`.
 */
export async function requireAdminCaller(
  headers: { authorization?: string; operatorId?: unknown; permission?: unknown },
  accepted: readonly ConfigPermission[],
): Promise<AdminCaller> {
  const issuer = process.env.ADMIN_OIDC_ISSUER;
  const jwksUrl = process.env.ADMIN_OIDC_JWKS_URL;
  const client = process.env.CONFIG_COMMAND_CLIENT_ID;
  const audience = process.env.CONFIG_COMMAND_AUDIENCE;
  if (!issuer || !jwksUrl || !client || !audience) {
    throw unavailable("CONFIG_COMMAND_UNCONFIGURED", "Configuration command API is not configured");
  }
  const caller = await verifyBearer(headers.authorization, issuer, jwksUrl, audience);
  if (caller !== client) throw forbidden("CLIENT_REJECTED", "Token client is not the configuration command client");
  const permission = headers.permission;
  if (typeof permission !== "string" || !(accepted as readonly string[]).includes(permission)) {
    throw forbidden("COMMAND_PERMISSION_REJECTED", "Command was not authorized with the required permission");
  }
  const operatorId = typeof headers.operatorId === "string" ? headers.operatorId.trim() : "";
  if (!operatorId || operatorId.length > 200) throw forbidden("COMMAND_OPERATOR_MISSING", "Command carries no operator");
  return { operatorId, permission: permission as ConfigPermission };
}

/** Identifies the consumer service behind a synchronization request, or refuses it. */
export type ReaderAuth = (authorization: string | undefined) => Promise<ConsumerService>;

/**
 * Default reader check: a client-credentials token from the configured issuer, for the
 * configured audience, from a client listed in `CONFIG_READ_CLIENTS` as `client=service`
 * pairs. Which issuer and clients these are is a deployment decision; with any value
 * missing every reader is refused.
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
  const caller = await verifyBearer(authorization, issuer, jwksUrl, audience);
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
