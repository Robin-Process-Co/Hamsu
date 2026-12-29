import {
  FINNOTECH_HOSTS,
  FINNOTECH_REFRESH_WIRE_PATH,
  loadFinnotechSecrets,
  loadFinnotechTokenState,
  storeRotatedFinnotechToken,
  type FinnotechEnvironment,
} from "./finnotech-settings";

export type TokenCheckResult = {
  credentialCheck: "succeeded" | "failed";
  scopeEntitled: boolean | "unknown";
  scopes: string[];
  /** What a successful check establishes; null when no token was issued. */
  proves: string | null;
  reason?: string;
  /** Only when the provider answered with an error status: that status and its own error code. */
  httpStatus?: number;
  providerCode?: string | null;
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
let staleCheck = true;

/** Test-only: skip the post-acquisition Vault re-read in unit tests without Vault. */
export function setFinnotechStaleCheck(next: boolean): void {
  staleCheck = next;
}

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

class TokenHttpFailure extends Error {
  constructor(
    reason: string,
    readonly httpStatus: number,
    readonly providerCode: string | null,
  ) {
    super(reason);
  }
}

/** A code that shares this many characters in a row with a value of the request may be a part of it. */
const ECHO_LENGTH = 5;

/** Letter case and separators do not hide an echo. */
const plain = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/g, "");

function echoes(rawCode: string, rawValue: string): boolean {
  const code = plain(rawCode);
  const value = plain(rawValue);
  if (value.length <= ECHO_LENGTH) return value !== "" && code.includes(value);
  for (let i = 0; i + ECHO_LENGTH <= value.length; i += 1) {
    if (code.includes(value.slice(i, i + ECHO_LENGTH))) return true;
  }
  return false;
}

/**
 * The provider's error code, for display. The text comes from outside: only a short identifier
 * passes, and never one that repeats a value of the request or a part of it.
 */
function providerErrorCode(payload: unknown, sent: string[]): string | null {
  const code = asRecord(asRecord(payload)?.error)?.code;
  if (typeof code !== "string" || !/^[A-Za-z0-9_.-]{1,64}$/.test(code)) return null;
  return sent.some((value) => echoes(code, value)) ? null : code;
}

async function postToken(
  environment: FinnotechEnvironment,
  clientId: string,
  secret: string,
  nid: string,
  scope: string,
): Promise<CacheEntry> {
  const authorization = basicAuth(clientId, secret);
  let response: TokenHttpResponse;
  try {
    response = await tokenFetch(`${FINNOTECH_HOSTS[environment]}/dev/v2/oauth2/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: authorization,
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
  if (!response.ok) {
    const { status } = response;
    const failure = asRecord(await response.json().catch(() => null));
    // Finnotech's edge answers a refused source IP with a non-JSON page; the OAuth service
    // answers a refused credential with a JSON envelope. Only the latter is a credential problem.
    const reason =
      status === 401 ? "FINNOTECH_TOKEN_REJECTED"
      : status === 403 ? (failure && (failure.status === "FAILED" || failure.error) ? "FINNOTECH_TOKEN_REJECTED" : "FINNOTECH_NETWORK_BLOCKED")
      : status >= 400 && status < 500 && status !== 408 && status !== 429 ? "FINNOTECH_TOKEN_REQUEST_REFUSED"
      : "FINNOTECH_TOKEN_HTTP_FAILED";
    throw new TokenHttpFailure(reason, status, providerErrorCode(failure, [clientId, secret, nid, authorization.slice("Basic ".length)]));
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
    const entry = await postToken(environment, clientId, secret, nid, scope);
    if (staleCheck) {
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
      proves: null,
      reason,
      ...(err instanceof TokenHttpFailure ? { httpStatus: err.httpStatus, providerCode: err.providerCode } : {}),
    };
  }
}

export type TokenValidity = {
  present: boolean;
  source: "bundle" | "rotated" | null;
  expiresAt: string | null;
  /** null when the token carries no readable expiry. */
  expired: boolean | null;
  scopes: string[] | null;
  refreshTokenConfigured: boolean;
  refreshAvailable: boolean;
  message: string;
};

/**
 * Local validity of the stored access token: presence, expiry and scopes read from the token
 * itself. No provider call is made, because every Finnotech operation that would prove the token
 * is billable or identity-bearing; the provider's acceptance shows only in a real call.
 */
export async function validateStoredFinnotechToken(): Promise<TokenValidity> {
  const state = await loadFinnotechTokenState();
  const token = state.token;
  const refreshAvailable = Boolean(FINNOTECH_REFRESH_WIRE_PATH && token?.refreshToken && state.secret);
  if (!token) {
    return {
      present: false,
      source: null,
      expiresAt: null,
      expired: null,
      scopes: null,
      refreshTokenConfigured: false,
      refreshAvailable: false,
      message: "توکن دسترسی ذخیره نشده است. توکن صادرشده در کنسول فین‌تک را وارد کنید یا روش دریافت خودکار را برگزینید.",
    };
  }
  const expired = token.expiresAt ? token.expiresAt <= Date.now() : null;
  const message =
    expired === true
      ? refreshAvailable
        ? "توکن منقضی شده است. «تمدید توکن» را بزنید."
        : state.secret
          ? "توکن منقضی شده است. سرویس هویت با شناسه و گذرواژه برنامه توکن تازه دریافت می‌کند؛ یا توکن تازه وارد کنید."
          : "توکن منقضی شده است. توکن تازه از کنسول فین‌تک وارد کنید."
      : expired === false
        ? "توکن ساختار معتبر دارد و منقضی نشده است. پذیرش آن توسط فین‌تک فقط با فراخوانی واقعی سرویس تأیید می‌شود."
        : "زمان انقضا از خود توکن خوانده نشد. توکن تا زمانی که فین‌تک آن را رد کند استفاده می‌شود.";
  return {
    present: true,
    source: token.source,
    expiresAt: token.expiresAt ? new Date(token.expiresAt).toISOString() : null,
    expired,
    scopes: token.scopes,
    refreshTokenConfigured: Boolean(token.refreshToken),
    refreshAvailable,
    message,
  };
}

/**
 * Renews the stored token through the refresh contract. Refused with FINNOTECH_REFRESH_UNAPPROVED
 * until the owner records the wire path. The new token is written with check-and-set, so a
 * concurrent rotation by identity-service wins and this call reports a conflict instead of
 * overwriting it. Never returns token values.
 */
export async function refreshStoredFinnotechToken(): Promise<{ expiresAt: string | null }> {
  if (!FINNOTECH_REFRESH_WIRE_PATH) throw new Error("FINNOTECH_REFRESH_UNAPPROVED");
  const state = await loadFinnotechTokenState();
  const token = state.token;
  if (!state.environment || !token?.refreshToken || !state.clientId || !state.secret) {
    throw new Error("FINNOTECH_REFRESH_UNAVAILABLE");
  }
  let response: TokenHttpResponse;
  try {
    response = await tokenFetch(`${FINNOTECH_HOSTS[state.environment]}${FINNOTECH_REFRESH_WIRE_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: basicAuth(state.clientId, state.secret) },
      body: JSON.stringify({ grant_type: "refresh_token", token_type: "CLIENT-CREDENTIAL", refresh_token: token.refreshToken }),
    });
  } catch {
    throw new Error("FINNOTECH_TOKEN_NETWORK");
  }
  if (response.status === 403) {
    const body = asRecord(await response.json().catch(() => null));
    throw new Error(body && (body.status === "FAILED" || body.error) ? "FINNOTECH_TOKEN_REJECTED" : "FINNOTECH_NETWORK_BLOCKED");
  }
  const body = asRecord(await response.json().catch(() => null));
  const result = asRecord(body?.result);
  const value = typeof result?.value === "string" ? result.value : "";
  const lifeTime = tokenExpiryMs(result?.lifeTime);
  if (!response.ok || body?.status !== "DONE" || !value || lifeTime == null) throw new Error("FINNOTECH_TOKEN_REJECTED");
  const expiresAt = Date.now() + lifeTime;
  const stored = await storeRotatedFinnotechToken(token.tokensCas, {
    credentialVersion: state.credentialVersion,
    accessToken: value,
    refreshToken: typeof result?.refreshToken === "string" && result.refreshToken ? result.refreshToken : token.refreshToken,
    expiresAt,
    scopes: Array.isArray(result?.scopes) ? result.scopes.filter((s): s is string => typeof s === "string") : token.scopes,
    source: "admin_refresh",
    rotatedAt: new Date().toISOString(),
  });
  if (!stored) throw new Error("FINNOTECH_TOKEN_STALE");
  clearFinnotechTokenCache();
  return { expiresAt: new Date(expiresAt).toISOString() };
}
