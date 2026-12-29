import { readFileSync } from "fs";

export type ServiceTokenSettings = { tokenUrl?: string; clientId?: string; secretFile?: string };

/** No token was obtained, so no call was made with it. */
export class ServiceTokenUnavailable extends Error {}

/** The secret as rendered by the Vault Agent, or null when a setting is missing or the file has none. */
function readSecret(settings: ServiceTokenSettings): string | null {
  if (!settings.tokenUrl || !settings.clientId || !settings.secretFile) return null;
  try {
    return readFileSync(settings.secretFile, "utf8").trim() || null;
  } catch {
    return null;
  }
}

/**
 * Tokens of a service's own identity (Decision D-163), one per API of the main plane: every scope adds
 * one audience, so a token for one API is refused by the others. Settings are read at each call,
 * because the Agent may write the secret after the service has started.
 */
export function createServiceTokenSource(settings: () => ServiceTokenSettings): {
  configured(): boolean;
  get(scope: string): Promise<string>;
  forget(scope: string): void;
} {
  const cache = new Map<string, { token: string; expiresAt: number }>();
  return {
    configured: () => readSecret(settings()) !== null,
    async get(scope) {
      const known = cache.get(scope);
      if (known && known.expiresAt - 30_000 > Date.now()) return known.token;
      const current = settings();
      const secret = readSecret(current);
      if (!secret) throw new ServiceTokenUnavailable("The service identity is not configured");
      let res: Response;
      try {
        res = await fetch(current.tokenUrl as string, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ grant_type: "client_credentials", client_id: current.clientId as string, client_secret: secret, scope }),
          signal: AbortSignal.timeout(5000),
        });
      } catch {
        throw new ServiceTokenUnavailable("The service credential could not be obtained");
      }
      const body = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
      if (!res.ok || !body?.access_token) throw new ServiceTokenUnavailable("The service credential could not be obtained");
      cache.set(scope, { token: body.access_token, expiresAt: Date.now() + Math.max(30, Number(body.expires_in) || 60) * 1000 });
      return body.access_token;
    },
    forget: (scope) => void cache.delete(scope),
  };
}
