import { createPublicKey, verify } from "crypto";

type Jwk = { kty?: string; kid?: string; n?: string; e?: string; alg?: string; use?: string };
type Jwks = { keys?: Jwk[] };

let cached: { fetchedAt: number; keys: Jwks } | null = null;

export function decodeJwtPart<T>(part: string): T {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as T;
}

export async function verifyIdToken(input: {
  idToken: string;
  jwksUrl: string;
  issuer: string;
  audience: string;
  nonce: string;
  nowEpochSeconds: number;
}): Promise<{ subject: string; email: string }> {
  const parts = input.idToken.split(".");
  if (parts.length !== 3) throw new Error("id token shape rejected");
  const header = decodeJwtPart<{ alg?: string; kid?: string }>(parts[0]);
  const payload = decodeJwtPart<{
    iss?: string;
    aud?: string | string[];
    azp?: string;
    exp?: number;
    nonce?: string;
    sub?: string;
    email?: string;
  }>(parts[1]);
  if (header.alg !== "RS256") throw new Error("id token algorithm rejected");
  if (payload.iss !== input.issuer) throw new Error("id token issuer rejected");
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audiences.includes(input.audience)) throw new Error("id token audience rejected");
  if (payload.azp && payload.azp !== input.audience) throw new Error("id token azp rejected");
  if (payload.nonce !== input.nonce) throw new Error("id token nonce rejected");
  if (!payload.exp || payload.exp <= input.nowEpochSeconds) throw new Error("id token expired");
  if (!payload.sub || !payload.email) throw new Error("id token subject rejected");

  const jwks = await loadJwks(input.jwksUrl);
  const jwk = jwks.keys?.find((key) => key.kid === header.kid && key.kty === "RSA");
  if (!jwk) throw new Error("id token signing key rejected");
  const publicKey = createPublicKey({ key: jwk as unknown as Record<string, string>, format: "jwk" });
  const valid = verify(
    "RSA-SHA256",
    Buffer.from(`${parts[0]}.${parts[1]}`),
    publicKey,
    Buffer.from(parts[2], "base64url"),
  );
  if (!valid) throw new Error("id token signature rejected");
  return { subject: payload.sub, email: payload.email.toLowerCase() };
}

async function loadJwks(url: string): Promise<Jwks> {
  if (cached && Date.now() - cached.fetchedAt < 5 * 60 * 1000) return cached.keys;
  const response = await fetch(url);
  if (!response.ok) throw new Error("jwks unavailable");
  const keys = (await response.json()) as Jwks;
  cached = { fetchedAt: Date.now(), keys };
  return keys;
}
