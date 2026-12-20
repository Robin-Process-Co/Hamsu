import {
  FINNOTECH_HOSTS,
  loadFinnotechSecrets,
  type FinnotechEnvironment,
} from "./finnotech-settings";

export type TokenCheckResult = {
  credentialCheck: "succeeded" | "failed";
  scopeEntitled: boolean | "unknown";
  scopes: string[];
  proves: string;
  reason?: string;
};

export type TokenHttpResponse = {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
};

export type TokenFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<TokenHttpResponse>;

const PROVES =
  "نقطهٔ توکن مجاز با وضعیت DONE برای همین اسکوپ پاسخ داد. این بررسی پیامک نمی‌فرستد، مدرک هویت ارسال نمی‌کند و حساب را تغییر نمی‌دهد. نبود اسکوپ یعنی توکن آن اسکوپ را نداشت.";

type CacheEntry = {
  value: string;
  expiresAt: number;
  scopes: string[];
};

const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<CacheEntry>>();

/** Upper bound for one token request; a hung provider must not hold the Admin request. */
const TOKEN_TIMEOUT_MS = 15_000;

const defaultFetch: TokenFetch = (url, init) =>
  fetch(url, { ...init, signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS) });

let tokenFetch: TokenFetch = defaultFetch;

/** Test-only fetch replacement. Production keeps the platform fetch. */
export function setFinnotechTokenFetch(next: TokenFetch | null): void {
  tokenFetch = next ?? defaultFetch;
}

export function clearFinnotechTokenCache(): void {
  cache.clear();
  inflight.clear();
}

function cacheKey(version: number, environment: FinnotechEnvironment, scope: string): string {
  return `${version}|${environment}|${scope}`;
}

function basicAuth(clientId: string, secret: string): string {
  return `Basic ${Buffer.from(`${clientId}:${secret}`, "utf8").toString("base64")}`;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/**
 * lifeTime is milliseconds (D-139). A missing or non-positive value is rejected.
 */
export function tokenExpiryMs(lifeTime: unknown): number | null {
  const value = Number(lifeTime);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value;
}

async function postToken(
  environment: FinnotechEnvironment,
  clientId: string,
  secret: string,
  nid: string,
  scope: string,
): Promise<CacheEntry> {
  let response: TokenHttpResponse;
  try {
    response = await tokenFetch(`${FINNOTECH_HOSTS[environment]}/dev/v2/oauth2/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: basicAuth(clientId, secret),
    },
    body: JSON.stringify({
      grant_type: "client_credentials",
      nid,
      scopes: scope,
    }),
  });
  } catch {
    throw new Error("FINNOTECH_TOKEN_NETWORK");
  }
  if (response.status === 401 || response.status === 403) {
    throw new Error("FINNOTECH_TOKEN_REJECTED");
  }
  if (!response.ok) {
    throw new Error("FINNOTECH_TOKEN_HTTP_FAILED");
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("FINNOTECH_TOKEN_MALFORMED");
  }
  const body = asRecord(payload);
  const result = asRecord(body?.result);
  const value = typeof result?.value === "string" ? result.value : "";
  if (body?.status !== "DONE" || !value) {
    throw new Error("FINNOTECH_TOKEN_REJECTED");
  }
  const lifeTime = tokenExpiryMs(result?.lifeTime);
  if (lifeTime == null) {
    throw new Error("FINNOTECH_TOKEN_MALFORMED");
  }
  const scopes = Array.isArray(result?.scopes)
    ? result.scopes.filter((item): item is string => typeof item === "string")
    : [];
  return {
    value,
    expiresAt: Date.now() + lifeTime,
    scopes,
  };
}

async function acquire(
  environment: FinnotechEnvironment,
  clientId: string,
  secret: string,
  nid: string,
  scope: string,
  version: number,
): Promise<CacheEntry> {
  const key = cacheKey(version, environment, scope);
  const cached = cache.get(key);
  const now = Date.now();
  if (cached && cached.expiresAt - 60_000 > now) return cached;
  const pending = inflight.get(key);
  if (pending) return pending;
  const work = (async () => {
    // Refresh stays unused. The OpenAPI path is /dev/v2/oauth2/token/refresh, and the
    // operation description still says POST /dev/v2/oauth2/token. Do not call either.
    const entry = await postToken(environment, clientId, secret, nid, scope);
    if (process.env.FINNOTECH_SETTINGS_PATH?.trim()) {
      const current = await loadFinnotechSecrets();
      if (!current || current.credentialVersion !== version) {
        throw new Error("FINNOTECH_TOKEN_STALE");
      }
    }
    cache.set(key, entry);
    return entry;
  })().finally(() => {
    inflight.delete(key);
  });
  inflight.set(key, work);
  return work;
}

/**
 * Credential check against the documented token endpoint only.
 * The returned object never includes the access token or refresh token.
 */
export async function checkFinnotechCredential(input: {
  environment: FinnotechEnvironment;
  clientId: string;
  secret: string;
  nid: string;
  scope: string;
  credentialVersion: number;
}): Promise<TokenCheckResult> {
  try {
    clearFinnotechTokenCache();
    const entry = await acquire(
      input.environment,
      input.clientId,
      input.secret,
      input.nid,
      input.scope,
      input.credentialVersion,
    );
    const scopesReturned = entry.scopes.length > 0;
    return {
      credentialCheck: "succeeded",
      scopeEntitled: scopesReturned ? entry.scopes.includes(input.scope) : "unknown",
      scopes: entry.scopes,
      proves: PROVES,
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : "FINNOTECH_TOKEN_REJECTED";
    return {
      credentialCheck: "failed",
      scopeEntitled: "unknown",
      scopes: [],
      proves: PROVES,
      reason,
    };
  }
}
