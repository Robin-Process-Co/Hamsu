import { ForbiddenException, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { createPublicKey, verify } from "crypto";

type Jwk = { kty?: string; kid?: string; use?: string; n?: string; e?: string };
type Claims = { iss?: unknown; aud?: unknown; azp?: unknown; exp?: unknown; nbf?: unknown };

const KEY_TTL_MS = 5 * 60 * 1000;
const KEY_RETRY_MS = 10 * 1000;
let cache: { url: string; fetchedAt: number; keys: Jwk[] } | null = null;

const rejected = () => new UnauthorizedException({ code: "SERVICE_TOKEN_REJECTED", message: "A valid service token is required" });

/** The participation context and the party resolution (D-172): the market services. */
export const requireParticipationCaller = (authorization: string | undefined): Promise<string> =>
  requireServiceCaller(authorization, process.env.PARTICIPATION_AUDIENCE, process.env.PARTICIPATION_CLIENTS);

/** The recipients of a party (TD-034): another audience, so neither token opens the other read. */
export const requirePartyRecipientsCaller = (authorization: string | undefined): Promise<string> =>
  requireServiceCaller(authorization, process.env.PARTY_RECIPIENTS_AUDIENCE, process.env.PARTY_RECIPIENTS_CLIENTS);

/** The code that confirms a competition result (D-291): competition-service only. */
export const requireResultConfirmationCaller = (authorization: string | undefined): Promise<string> =>
  requireServiceCaller(authorization, process.env.RESULT_CONFIRMATION_AUDIENCE, process.env.RESULT_CONFIRMATION_CLIENTS);

/** Whether a party is verified and not held (D-291): competition-service only, before it establishes a transaction. */
export const requirePartyStandingCaller = (authorization: string | undefined): Promise<string> =>
  requireServiceCaller(authorization, process.env.PARTY_STANDING_AUDIENCE, process.env.PARTY_STANDING_CLIENTS);

/** The identity restrictions of every party (D-229): the two services that stop or pause something for them. */
export const requirePartyRestrictionCaller = (authorization: string | undefined): Promise<string> =>
  requireServiceCaller(authorization, process.env.PARTY_RESTRICTION_AUDIENCE, process.env.PARTY_RESTRICTION_CLIENTS);

/** The verified address of one account, at the moment of sending: notification-service only. */
export const requireAccountContactCaller = (authorization: string | undefined): Promise<string> =>
  requireServiceCaller(authorization, process.env.ACCOUNT_CONTACT_AUDIENCE, process.env.ACCOUNT_CONTACT_CLIENTS);

/**
 * Main-plane service caller of an internal identity route (Decisions D-163, D-172): a
 * client-credentials token of the `hamsu-services` realm for this audience only, from a listed
 * client. User and Admin tokens have another issuer. With any setting missing every caller is
 * refused, and the `x-hamsu-caller` header is not looked at.
 */
async function requireServiceCaller(authorization: string | undefined, audienceSetting?: string, clientsSetting?: string): Promise<string> {
  const issuer = process.env.PARTICIPATION_OIDC_ISSUER?.trim();
  const jwksUrl = process.env.PARTICIPATION_JWKS_URL?.trim();
  const audience = audienceSetting?.trim();
  const clients = (clientsSetting ?? "").split(",").map((c) => c.trim()).filter(Boolean);
  if (!issuer || !jwksUrl || !audience || clients.length === 0) {
    throw new ServiceUnavailableException({ code: "PARTICIPATION_CALLER_UNCONFIGURED", message: "Service callers are not configured" });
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
  if (typeof claims.azp !== "string" || !clients.includes(claims.azp)) {
    throw new ForbiddenException({ code: "SERVICE_CLIENT_REJECTED", message: "This service may not use this read" });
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
    throw new ServiceUnavailableException({ code: "SERVICE_KEYS_UNAVAILABLE", message: "Service tokens cannot be verified now" });
  }
  return find();
}
