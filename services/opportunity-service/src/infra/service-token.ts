import { readFileSync } from "fs";

/** `configured` is false when a setting is missing, and true when the issuer gave no token. */
export class ServiceTokenError extends Error {
  constructor(readonly configured: boolean, message: string) {
    super(message);
  }
}

const cache = new Map<string, { token: string; expiresAt: number }>();

/**
 * Token of this service's own identity (Decision D-163) for one API of the main plane. Every scope
 * adds one audience, so a token for one API is refused by the others.
 */
export async function serviceToken(scope: string): Promise<string> {
  const tokenUrl = process.env.CONFIG_READ_TOKEN_URL;
  const clientId = process.env.CONFIG_READ_CLIENT_ID;
  const secretFile = process.env.CONFIG_READ_CLIENT_SECRET_FILE;
  if (!tokenUrl || !clientId || !secretFile) throw new ServiceTokenError(false, "The service identity is not configured");
  const known = cache.get(scope);
  if (known && known.expiresAt - 30_000 > Date.now()) return known.token;
  let secret: string;
  try {
    secret = readFileSync(secretFile, "utf8").trim();
  } catch {
    throw new ServiceTokenError(false, "The service credential is not readable");
  }
  if (!secret) throw new ServiceTokenError(false, "The service credential is empty");
  let res: Response;
  try {
    res = await fetch(tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: clientId, client_secret: secret, scope }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    throw new ServiceTokenError(true, "The service credential could not be obtained");
  }
  const body = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
  if (!res.ok || !body?.access_token) throw new ServiceTokenError(true, "The service credential could not be obtained");
  cache.set(scope, { token: body.access_token, expiresAt: Date.now() + Math.max(30, Number(body.expires_in) || 60) * 1000 });
  return body.access_token;
}

/** After a 401 the next call asks for a new token. */
export function forgetServiceToken(scope: string): void {
  cache.delete(scope);
}
