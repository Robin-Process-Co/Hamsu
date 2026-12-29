import { createVaultKvClient, VaultKvError, type VaultKvClient } from "./vault-kv";

/** Approved Finnotech hosts only (D-139). */
export const FINNOTECH_HOSTS = {
  production: "https://api.finnotech.ir",
  sandbox: "https://sandboxapi.finnotech.ir",
} as const;

export type FinnotechEnvironment = keyof typeof FINNOTECH_HOSTS;

export const FINNOTECH_SERVICE_KEYS = [
  "shahkar",
  "smsOtp",
  "visualKyc",
  "companyInfo",
  "boardMembers",
  "authorizedSignatories",
  "membershipMatch",
  "identificationInquiry",
  "ocr",
  "deathStatusInquiry",
  "foreignerIdInquiry",
  "smsShahkar",
  "chaparMessaging",
] as const;

export type FinnotechServiceKey = (typeof FINNOTECH_SERVICE_KEYS)[number];

export const FINNOTECH_SERVICE_SCOPES: Record<FinnotechServiceKey, string> = {
  shahkar: "facility:shahkar:get",
  smsOtp: "facility:finnotext-otp:post",
  visualKyc: "kyc:compare-live-video-with-national-card-image:post",
  companyInfo: "kyb:company-info:get",
  boardMembers: "kyb:board-members:get",
  authorizedSignatories: "kyb:authorized-signatories:get",
  membershipMatch: "kyb:match-legal-id-with-members:get",
  // Prepared, never required by an applicant journey (D-140 §4).
  identificationInquiry: "kyc:identification-inquiry:get",
  ocr: "kyc:ocr-verification:post",
  // Contracted 2026-12-21 (TASK 11); evidence adapters, D-140 amendment.
  deathStatusInquiry: "kyc:death-status-inquiry:get",
  foreignerIdInquiry: "kyc:foreigner-id-inquiry:get",
  smsShahkar: "kyc:sms-shahkar-send:get",
  chaparMessaging: "messaging:chapar:post",
};

/**
 * Provider operations whose request semantics are not yet confirmed by Finnotech. They are never
 * called, cannot be enabled, and are excluded from journeys until the owner records the provider's
 * confirmation (D-140 amendment). `legalId` = company national ID is an assumption, not a contract.
 */
export const FINNOTECH_CONTRACT_PENDING: Partial<Record<FinnotechServiceKey, string>> = {
  membershipMatch: "LEGAL_ID_SEMANTICS_UNCONFIRMED",
  // The contract grants kyc:sms-shahkar-send:get; the public OpenAPI documents
  // facility:sms-shahkar-send:get and no verification step for the sent code.
  smsShahkar: "SCOPE_AND_VERIFY_STEP_UNCONFIRMED",
  // messaging:chapar:post is contracted but absent from the public OpenAPI.
  chaparMessaging: "OPERATION_UNDOCUMENTED",
};

export function finnotechContractPending(key: FinnotechServiceKey): boolean {
  return Boolean(FINNOTECH_CONTRACT_PENDING[key]);
}

/**
 * Scopes the owner's Finnotech contract grants (TASK 11 reconciliation, D-140 amendment
 * 2026-12-21). A service whose scope is absent is shown as not contracted; nothing is enabled
 * from this list.
 */
export const FINNOTECH_CONTRACTED_SCOPES: readonly string[] = [
  "messaging:chapar:post",
  "kyc:identification-inquiry:get",
  "kyc:sms-shahkar-send:get",
  "kyc:death-status-inquiry:get",
  "kyc:compare-live-video-with-national-card-image:post",
  "kyb:match-legal-id-with-members:get",
  "kyc:foreigner-id-inquiry:get",
  "kyb:board-members:get",
  "kyb:company-info:get",
];

/**
 * Refresh wire path. The getting-started guide (§5) and the OpenAPI description say
 * `POST /dev/v2/oauth2/token`, while the OpenAPI path key is `/dev/v2/oauth2/token/refresh`
 * (D-140 §5). It stays null until the owner records which one applies; until then a direct token
 * is used until it expires and client-credentials acquisition covers renewal.
 */
export const FINNOTECH_REFRESH_WIRE_PATH: string | null = null;

export function buildClientCredentialRefreshBody(refreshToken: string): Record<string, string> {
  return { grant_type: "refresh_token", token_type: "CLIENT-CREDENTIAL", refresh_token: refreshToken };
}

export type FinnotechAuthMode = "client_credentials" | "direct_token";

/** The credential bundle stored as one Vault KV v2 entry; every save is one atomic version. */
export type FinnotechConfigBundle = {
  authMode: FinnotechAuthMode;
  /**
   * Direct-token mode only: when true, an expired or refused stored token may be replaced by a
   * client-credentials token. Off by default; only an Admin save with `finnotech:manage` sets it.
   */
  clientCredentialsFallback: boolean;
  clientId: string;
  clientSecret: string;
  nid: string;
  environment: FinnotechEnvironment | "";
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt: number | null;
  accessTokenScopes: string[] | null;
  smsFrom: string;
  templateId: string;
  services: Record<FinnotechServiceKey, boolean>;
  /** Monotonic; changes whenever credential material changes, never on a toggle-only save. */
  credentialVersion: number;
  updatedAt: string;
  updatedBy: string;
  operation: string;
  restoredFrom: number | null;
};

/** Rotated tokens, kept apart from the bundle so identity can rotate without write access to it. */
export type FinnotechTokenRecord = {
  credentialVersion: number;
  accessToken: string;
  refreshToken: string;
  expiresAt: number | null;
  scopes: string[] | null;
  source: string;
  rotatedAt: string;
};

export type FinnotechEffectiveToken = {
  accessToken: string;
  refreshToken: string;
  expiresAt: number | null;
  scopes: string[] | null;
  /** Version of the rotated-token entry this token came from, 0 when it came from the bundle. */
  tokensVersion: number;
  /** Current version of the rotated-token entry (for check-and-set), 0 when it does not exist. */
  tokensCas: number;
};

export type FinnotechRuntimeConfig = {
  authMode: FinnotechAuthMode;
  clientCredentialsFallback: boolean;
  clientId: string;
  nid: string;
  environment: FinnotechEnvironment;
  host: string;
  configVersion: number;
  credentialVersion: number;
  smsFrom: string;
  templateId: string;
  services: Record<FinnotechServiceKey, boolean>;
  /** Empty when the bundle has no client secret (direct-token mode). */
  secret: string;
  token: FinnotechEffectiveToken | null;
};

const EMPTY_SERVICES: Record<FinnotechServiceKey, boolean> = Object.fromEntries(
  FINNOTECH_SERVICE_KEYS.map((key) => [key, false]),
) as Record<FinnotechServiceKey, boolean>;

function str(value: unknown, max = 8192): string {
  return typeof value === "string" && value.length <= max ? value : "";
}

function scopeList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter((item): item is string => typeof item === "string" && item.length <= 128);
}

function positive(value: unknown): number | null {
  const n = Number(value);
  return value != null && Number.isFinite(n) && n > 0 ? n : null;
}

export function emptyFinnotechBundle(): FinnotechConfigBundle {
  return {
    authMode: "client_credentials",
    clientCredentialsFallback: false,
    clientId: "",
    clientSecret: "",
    nid: "",
    environment: "",
    accessToken: "",
    refreshToken: "",
    accessTokenExpiresAt: null,
    accessTokenScopes: null,
    smsFrom: "",
    templateId: "",
    services: { ...EMPTY_SERVICES },
    credentialVersion: 0,
    updatedAt: "",
    updatedBy: "",
    operation: "",
    restoredFrom: null,
  };
}

/** Unknown keys are dropped and malformed values become empty, so a bad entry fails closed. */
export function parseFinnotechBundle(data: unknown): FinnotechConfigBundle {
  const raw = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const services = { ...EMPTY_SERVICES };
  const rawServices = (raw.services && typeof raw.services === "object" ? raw.services : {}) as Record<string, unknown>;
  for (const key of FINNOTECH_SERVICE_KEYS) services[key] = rawServices[key] === true;
  return {
    authMode: raw.authMode === "direct_token" ? "direct_token" : "client_credentials",
    clientCredentialsFallback: raw.clientCredentialsFallback === true,
    clientId: str(raw.clientId, 128),
    clientSecret: str(raw.clientSecret, 512),
    // The caller is a person (national ID, 10 digits) or a company (national identifier, 11).
    nid: /^\d{10,11}$/.test(str(raw.nid, 11)) ? str(raw.nid, 11) : "",
    environment: raw.environment === "production" || raw.environment === "sandbox" ? raw.environment : "",
    accessToken: str(raw.accessToken),
    refreshToken: str(raw.refreshToken),
    accessTokenExpiresAt: positive(raw.accessTokenExpiresAt),
    accessTokenScopes: scopeList(raw.accessTokenScopes),
    smsFrom: str(raw.smsFrom, 32),
    templateId: str(raw.templateId, 64),
    services,
    credentialVersion: Number.isInteger(raw.credentialVersion) ? (raw.credentialVersion as number) : 0,
    updatedAt: str(raw.updatedAt, 64),
    updatedBy: str(raw.updatedBy, 128),
    operation: str(raw.operation, 32),
    restoredFrom: positive(raw.restoredFrom),
  };
}

export function parseFinnotechTokenRecord(data: unknown): FinnotechTokenRecord | null {
  if (!data || typeof data !== "object") return null;
  const raw = data as Record<string, unknown>;
  const accessToken = str(raw.accessToken);
  if (!accessToken || !Number.isInteger(raw.credentialVersion)) return null;
  return {
    credentialVersion: raw.credentialVersion as number,
    accessToken,
    refreshToken: str(raw.refreshToken),
    expiresAt: positive(raw.expiresAt),
    scopes: scopeList(raw.scopes),
    source: str(raw.source, 32),
    rotatedAt: str(raw.rotatedAt, 64),
  };
}

/**
 * Best-effort read of a Finnotech JWT payload: `exp` (seconds) or `iat` (seconds) + `lifeTime`
 * (milliseconds), and `scopes`. The signature is not verified; the values only schedule
 * renewal and select scopes. An opaque token yields nulls and is used until the provider refuses it.
 */
export function decodeFinnotechTokenClaims(token: string): { expiresAt: number | null; scopes: string[] | null } {
  const parts = token.split(".");
  if (parts.length !== 3) return { expiresAt: null, scopes: null };
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as Record<string, unknown>;
    const exp = positive(payload.exp);
    const iat = positive(payload.iat);
    const life = positive(payload.lifeTime);
    return {
      expiresAt: exp ? exp * 1000 : iat && life ? iat * 1000 + life : null,
      scopes: scopeList(payload.scopes),
    };
  } catch {
    return { expiresAt: null, scopes: null };
  }
}

/** Picks the rotated token when it belongs to the current credential generation. */
export function effectiveFinnotechToken(
  bundle: FinnotechConfigBundle,
  rotated: { record: FinnotechTokenRecord | null; version: number },
): FinnotechEffectiveToken | null {
  if (rotated.record && rotated.record.credentialVersion === bundle.credentialVersion) {
    return {
      accessToken: rotated.record.accessToken,
      refreshToken: rotated.record.refreshToken || bundle.refreshToken,
      expiresAt: rotated.record.expiresAt,
      scopes: rotated.record.scopes,
      tokensVersion: rotated.version,
      tokensCas: rotated.version,
    };
  }
  if (!bundle.accessToken) return null;
  return {
    accessToken: bundle.accessToken,
    refreshToken: bundle.refreshToken,
    expiresAt: bundle.accessTokenExpiresAt,
    scopes: bundle.accessTokenScopes,
    tokensVersion: 0,
    tokensCas: rotated.version,
  };
}

/** Mode-specific fields that are still missing. Empty means the bundle can authenticate. */
export function finnotechMissingFields(bundle: FinnotechConfigBundle, hasToken: boolean): string[] {
  const missing: string[] = [];
  if (!bundle.environment) missing.push("environment");
  if (!bundle.clientId) missing.push("clientId");
  if (bundle.authMode === "client_credentials") {
    if (!bundle.clientSecret) missing.push("clientSecret");
    if (!bundle.nid) missing.push("nid");
  } else if (!hasToken) {
    missing.push("accessToken");
  }
  return missing;
}

export const FINNOTECH_VAULT_CONFIG = "config";
export const FINNOTECH_VAULT_TOKENS = "tokens";

/** Vault prefix per environment, e.g. `dev/main/finnotech`; never shared across environments. */
export function finnotechVaultPrefix(): string {
  return process.env.FINNOTECH_VAULT_PATH?.trim() || "dev/main/finnotech";
}

let vaultClient: VaultKvClient | null = null;
let vaultClientKey = "";

/** Test seam: drops the cached Vault client and runtime cache after env changes. */
export function resetFinnotechVaultClient(): void {
  vaultClient = null;
  vaultClientKey = "";
  runtimeCache = null;
}

export function finnotechVaultClient(): VaultKvClient {
  const addr = process.env.VAULT_ADDR?.trim();
  const roleIdFile = process.env.FINNOTECH_VAULT_ROLE_ID_FILE?.trim();
  const secretIdFile = process.env.FINNOTECH_VAULT_SECRET_ID_FILE?.trim();
  if (!addr || !roleIdFile || !secretIdFile) throw new VaultKvError("VAULT_UNCONFIGURED");
  const key = `${addr}|${roleIdFile}|${secretIdFile}`;
  if (!vaultClient || key !== vaultClientKey) {
    vaultClient = createVaultKvClient({
      addr,
      roleIdFile,
      secretIdFile,
      mount: process.env.FINNOTECH_VAULT_MOUNT?.trim() || "secret",
    });
    vaultClientKey = key;
  }
  return vaultClient;
}

let runtimeCache: { at: number; value: FinnotechRuntimeConfig | null } | null = null;

function cacheMs(): number {
  const n = Number(process.env.FINNOTECH_CONFIG_CACHE_MS);
  return Number.isFinite(n) && n >= 0 ? n : 5_000;
}

/** Forces the next read to come from Vault (after a rotation or a refused token). */
export function invalidateFinnotechRuntimeConfig(): void {
  runtimeCache = null;
}

/**
 * Reads the Admin-managed bundle and any rotated token from Vault. Results are cached for a few
 * seconds so a save in Admin reaches identity without a restart. Missing configuration returns
 * null; a Vault failure throws, and callers treat it as "unavailable" (fail closed).
 */
export async function loadFinnotechRuntimeConfig(): Promise<FinnotechRuntimeConfig | null> {
  if (runtimeCache && Date.now() - runtimeCache.at < cacheMs()) return runtimeCache.value;
  const client = finnotechVaultClient();
  const prefix = finnotechVaultPrefix();
  const stored = await client.read(`${prefix}/${FINNOTECH_VAULT_CONFIG}`);
  let value: FinnotechRuntimeConfig | null = null;
  if (stored) {
    const bundle = parseFinnotechBundle(stored.data);
    const tokens = await client.read(`${prefix}/${FINNOTECH_VAULT_TOKENS}`);
    const token = effectiveFinnotechToken(bundle, {
      record: tokens ? parseFinnotechTokenRecord(tokens.data) : null,
      version: tokens?.version ?? 0,
    });
    const usable =
      bundle.environment !== "" && finnotechMissingFields(bundle, Boolean(token)).length === 0;
    if (usable && bundle.environment) {
      value = {
        authMode: bundle.authMode,
        clientCredentialsFallback: bundle.clientCredentialsFallback,
        clientId: bundle.clientId,
        nid: bundle.nid,
        environment: bundle.environment,
        host: FINNOTECH_HOSTS[bundle.environment],
        configVersion: stored.version,
        credentialVersion: bundle.credentialVersion,
        smsFrom: bundle.smsFrom,
        templateId: bundle.templateId,
        services: bundle.services,
        secret: bundle.clientSecret,
        token,
      };
    }
  }
  runtimeCache = { at: Date.now(), value };
  return value;
}

/**
 * Stores a rotated token with check-and-set against the version the caller read, so two
 * concurrent refreshes cannot both win. Returns false on a lost race; the caller re-reads.
 */
export async function storeRotatedFinnotechToken(
  expectedCas: number,
  record: FinnotechTokenRecord,
): Promise<boolean> {
  try {
    await finnotechVaultClient().write(`${finnotechVaultPrefix()}/${FINNOTECH_VAULT_TOKENS}`, record, expectedCas);
    return true;
  } catch (err) {
    if (err instanceof VaultKvError && err.message === "VAULT_CAS_CONFLICT") return false;
    throw err;
  } finally {
    invalidateFinnotechRuntimeConfig();
  }
}

export async function finnotechCredentialsConfigured(): Promise<boolean> {
  try {
    return (await loadFinnotechRuntimeConfig()) != null;
  } catch {
    return false;
  }
}
