/**
 * Main-plane service caller of an internal read of this service: a client-credentials token of the
 * `hamsu-services` realm (the service identity of Decision D-163), for one audience only, from a
 * listed client. With any setting missing every caller is refused. The same check as the service
 * caller of notification-service; no header stated by the caller is read as an authority.
 */
import { createPublicKey, verify } from "crypto";
import { forbidden, unauthorized, unavailable } from "./errors";

type Jwk = { kty?: string; kid?: string; use?: string; n?: string; e?: string };
type Claims = {
  iss?: unknown; aud?: unknown; azp?: unknown; client_id?: unknown; exp?: unknown; nbf?: unknown;
  preferred_username?: unknown;
};
export type ServiceCallerSettings = { issuer?: string; jwksUrl?: string; audience?: string; clients?: string };

const KEY_TTL_MS = 5 * 60 * 1000;
const KEY_RETRY_MS = 10 * 1000;
let cache: { url: string; fetchedAt: number; keys: Jwk[] } | null = null;

const rejected = () => unauthorized("A valid service token is required");

/** The client id of the verified caller. */
export async function requireServiceCaller(settings: ServiceCallerSettings, authorization: string | undefined): Promise<string> {
  const issuer = settings.issuer?.trim();
  const jwksUrl = settings.jwksUrl?.trim();
  const audience = settings.audience?.trim();
  const clients = (settings.clients ?? "").split(",").map((c) => c.trim()).filter(Boolean);
  if (!issuer || !jwksUrl || !audience || clients.length === 0) {
    throw unavailable("SERVICE_CALLER_UNCONFIGURED", "Service callers are not configured");
  }
  const token = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(authorization ?? "")?.[1];
  if (!token) throw rejected();
  const [head, body, signature] = token.split(".");
  let header: { alg?: unknown; kid?: unknown };
  let claims: Claims;
  try {
    header = JSON.parse(Buffer.from(head, "base64url").toString("utf8"));
    claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    throw rejected();
  }
  if (!header || !claims || header.alg !== "RS256" || typeof header.kid !== "string") throw rejected();
  const key = await signingKey(jwksUrl, header.kid);
  if (!key || !verify("RSA-SHA256", Buffer.from(`${head}.${body}`), createPublicKey({ key: key as never, format: "jwk" }), Buffer.from(signature, "base64url"))) {
    throw rejected();
  }
  const now = Date.now() / 1000;
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (
    claims.iss !== issuer || !audiences.includes(audience) ||
    typeof claims.exp !== "number" || claims.exp <= now ||
    (claims.nbf !== undefined && !(typeof claims.nbf === "number" && claims.nbf <= now + 5))
  ) throw rejected();
  const serviceAccount = typeof claims.preferred_username === "string" && claims.preferred_username.startsWith("service-account-");
  if (
    typeof claims.azp !== "string" || !clients.includes(claims.azp) || !serviceAccount ||
    (claims.client_id !== undefined && claims.client_id !== claims.azp)
  ) {
    throw forbidden("SERVICE_CLIENT_REJECTED", "This client may not use this read");
  }
  return claims.azp;
}

/** An unknown key id refreshes the set at most once per retry window, so bad tokens cannot flood the issuer. */
async function signingKey(url: string, kid: string): Promise<Jwk | undefined> {
  const find = () => cache?.keys.find((k) => k.kid === kid && k.kty === "RSA" && (k.use ?? "sig") === "sig");
  const age = cache?.url === url ? Date.now() - cache.fetchedAt : Infinity;
  const known = age < KEY_TTL_MS ? find() : undefined;
  if (known || age < KEY_RETRY_MS) return known;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    const body = (await res.json()) as { keys?: Jwk[] };
    if (!res.ok || !Array.isArray(body.keys)) throw new Error("jwks");
    cache = { url, fetchedAt: Date.now(), keys: body.keys };
  } catch {
    throw unavailable("SERVICE_KEYS_UNAVAILABLE", "Service tokens cannot be verified now");
  }
  return find();
}
