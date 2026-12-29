import { reportLostRecord, writeAdminAudit } from "./admin-audit";
import { PANEL_OUTCOME_UNKNOWN } from "./panel-write";
import { createVaultKvClient, VaultKvError, type VaultKvClient } from "./vault-kv";

type AuditWriter = typeof writeAdminAudit;
let auditWriter: AuditWriter = writeAdminAudit;

/** Test-only audit replacement so isolated tests do not need the Admin database. */
export function setFinnotechAuditWriter(next: AuditWriter | null): void {
  auditWriter = next ?? writeAdminAudit;
}

/** Approved Finnotech hosts only (D-139). Arbitrary hosts are rejected. */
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

/** Scopes in the owner's Finnotech contract (D-140 amendment 2026-12-21). */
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

export function finnotechServiceContracted(key: FinnotechServiceKey): boolean {
  return FINNOTECH_CONTRACTED_SCOPES.includes(FINNOTECH_SERVICE_SCOPES[key]);
}

/**
 * Refresh wire path; mirrors `packages/shared`. Null until the owner records which documented
 * path applies (guide §5 and the OpenAPI description say `/dev/v2/oauth2/token`, the OpenAPI path
 * key says `/dev/v2/oauth2/token/refresh`).
 */
export const FINNOTECH_REFRESH_WIRE_PATH: string | null = null;

export const FINNOTECH_VERIFIED_SCOPES = FINNOTECH_SERVICE_KEYS.map(
  (key) => FINNOTECH_SERVICE_SCOPES[key],
);

export type ReadinessFlag = "yes" | "no" | "unknown";

export type FinnotechAuthMode = "client_credentials" | "direct_token";

/** Single summary per service, most decisive first. */
export type FinnotechServiceState =
  | "contract_clarification"
  | "not_contracted"
  | "not_configured"
  | "disabled"
  | "unavailable"
  | "operational"
  | "authenticated"
  | "enabled";

export type FinnotechServiceStatus = {
  /** False while the provider has not confirmed the operation's request semantics. */
  contractConfirmed: boolean;
  /** Scope is in the owner's contract list. */
  contracted: boolean;
  configured: ReadinessFlag;
  credentialCheck: ReadinessFlag;
  contractEntitlement: ReadinessFlag;
  serviceEnabled: boolean;
  operationalVerification: ReadinessFlag;
  state: FinnotechServiceState;
};

export type FinnotechTokenView = {
  source: "bundle" | "rotated" | null;
  expiresAt: string | null;
  expired: boolean | null;
  scopes: string[] | null;
  refreshTokenConfigured: boolean;
};

export type FinnotechPublicSettings = {
  storage: "vault";
  authMode: FinnotechAuthMode;
  /** Direct-token mode: whether an expired or refused token may be replaced by client credentials. */
  clientCredentialsFallback: boolean;
  clientId: string;
  nidConfigured: boolean;
  nidMasked: string | null;
  environment: FinnotechEnvironment | null;
  host: string | null;
  /** Vault KV version of the bundle; sent back as the check-and-set value on save. */
  configVersion: number;
  credentialVersion: number;
  secretConfigured: boolean;
  accessTokenConfigured: boolean;
  token: FinnotechTokenView;
  refreshAvailable: boolean;
  missingFields: string[];
  secureStorageReady: boolean;
  secureStorageMessage?: string;
  services: Record<FinnotechServiceKey, boolean>;
  serviceStatus: Record<FinnotechServiceKey, FinnotechServiceStatus>;
  smsFrom: string;
  templateId: string;
  smsConfigured: boolean;
  configured: boolean;
  credentialCheck: ReadinessFlag;
  entitled: ReadinessFlag;
  operational: ReadinessFlag;
  updatedAt: string | null;
};

/** One atomic Vault entry; mirrors `FinnotechConfigBundle` in `packages/shared`. */
export type FinnotechBundle = {
  authMode: FinnotechAuthMode;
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
  credentialVersion: number;
  updatedAt: string;
  updatedBy: string;
  operation: string;
  restoredFrom: number | null;
};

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
  source: "bundle" | "rotated";
  /** Current version of the rotated-token entry, for check-and-set; 0 if absent. */
  tokensCas: number;
};

const EMPTY_SERVICES = Object.fromEntries(FINNOTECH_SERVICE_KEYS.map((k) => [k, false])) as Record<
  FinnotechServiceKey,
  boolean
>;

const CONFIG_PATH = "config";
const TOKENS_PATH = "tokens";

function emptyBundle(): FinnotechBundle {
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

/** The caller's identifier: a person's national ID (10 digits) or a company's (11), as text. */
const CALLER_ID = /^\d{10,11}$/;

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

export function parseBundle(data: unknown): FinnotechBundle {
  const raw = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const rawServices = (raw.services && typeof raw.services === "object" ? raw.services : {}) as Record<string, unknown>;
  const services = { ...EMPTY_SERVICES };
  for (const key of FINNOTECH_SERVICE_KEYS) services[key] = rawServices[key] === true;
  return {
    authMode: raw.authMode === "direct_token" ? "direct_token" : "client_credentials",
    clientCredentialsFallback: raw.clientCredentialsFallback === true,
    clientId: str(raw.clientId, 128),
    clientSecret: str(raw.clientSecret, 512),
    nid: CALLER_ID.test(str(raw.nid, 11)) ? str(raw.nid, 11) : "",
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

function parseTokenRecord(data: unknown): FinnotechTokenRecord | null {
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

/** Best-effort JWT payload read (`exp`, or `iat` + `lifeTime` ms, and `scopes`); unsigned. */
export function decodeTokenClaims(token: string): { expiresAt: number | null; scopes: string[] | null } {
  const parts = token.split(".");
  if (parts.length !== 3) return { expiresAt: null, scopes: null };
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as Record<string, unknown>;
    const exp = positive(payload.exp);
    const iat = positive(payload.iat);
    const life = positive(payload.lifeTime);
    return { expiresAt: exp ? exp * 1000 : iat && life ? iat * 1000 + life : null, scopes: scopeList(payload.scopes) };
  } catch {
    return { expiresAt: null, scopes: null };
  }
}

function effectiveToken(
  bundle: FinnotechBundle,
  rotated: FinnotechTokenRecord | null,
  tokensVersion: number,
): FinnotechEffectiveToken | null {
  if (rotated && rotated.credentialVersion === bundle.credentialVersion) {
    return {
      accessToken: rotated.accessToken,
      refreshToken: rotated.refreshToken || bundle.refreshToken,
      expiresAt: rotated.expiresAt,
      scopes: rotated.scopes,
      source: "rotated",
      tokensCas: tokensVersion,
    };
  }
  if (!bundle.accessToken) return null;
  return {
    accessToken: bundle.accessToken,
    refreshToken: bundle.refreshToken,
    expiresAt: bundle.accessTokenExpiresAt,
    scopes: bundle.accessTokenScopes,
    source: "bundle",
    tokensCas: tokensVersion,
  };
}

function missingFields(bundle: FinnotechBundle, hasToken: boolean): string[] {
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

// ---- Vault access -----------------------------------------------------------------------------

let client: VaultKvClient | null = null;
let clientKey = "";

function vaultEnv(): { addr: string; roleIdFile: string; secretIdFile: string } | null {
  const addr = process.env.VAULT_ADDR?.trim();
  const roleIdFile = process.env.FINNOTECH_VAULT_ROLE_ID_FILE?.trim();
  const secretIdFile = process.env.FINNOTECH_VAULT_SECRET_ID_FILE?.trim();
  return addr && roleIdFile && secretIdFile ? { addr, roleIdFile, secretIdFile } : null;
}

/** Test seam: forget the Vault client after environment changes. */
export function resetFinnotechVaultClient(): void {
  client = null;
  clientKey = "";
}

function storageReady(): boolean {
  return vaultEnv() != null;
}

function vault(): VaultKvClient {
  const env = vaultEnv();
  if (!env) throw new Error("FINNOTECH_STORAGE_UNCONFIGURED");
  const key = `${env.addr}|${env.roleIdFile}|${env.secretIdFile}`;
  if (!client || key !== clientKey) {
    client = createVaultKvClient({ ...env, mount: process.env.FINNOTECH_VAULT_MOUNT?.trim() || "secret" });
    clientKey = key;
  }
  return client;
}

function prefix(): string {
  return process.env.FINNOTECH_VAULT_PATH?.trim() || "dev/main/finnotech";
}

type State = {
  bundle: FinnotechBundle;
  version: number;
  token: FinnotechEffectiveToken | null;
  tokensVersion: number;
};

async function readState(): Promise<State> {
  const kv = vault();
  const stored = await kv.read(`${prefix()}/${CONFIG_PATH}`);
  const bundle = stored ? parseBundle(stored.data) : emptyBundle();
  const tokens = await kv.read(`${prefix()}/${TOKENS_PATH}`);
  const tokensVersion = tokens?.version ?? 0;
  return {
    bundle,
    version: stored?.version ?? 0,
    token: effectiveToken(bundle, tokens ? parseTokenRecord(tokens.data) : null, tokensVersion),
    tokensVersion,
  };
}

function maskNid(nid: string): string | null {
  if (!CALLER_ID.test(nid)) return null;
  return `${"*".repeat(nid.length - 2)}${nid.slice(-2)}`;
}

function baseState(
  key: FinnotechServiceKey,
  enabled: boolean,
  configured: boolean,
): FinnotechServiceState {
  if (finnotechContractPending(key)) return "contract_clarification";
  if (!finnotechServiceContracted(key)) return "not_contracted";
  if (!configured) return "not_configured";
  return enabled ? "enabled" : "disabled";
}

function toPublic(state: State): FinnotechPublicSettings {
  const { bundle, token } = state;
  const missing = missingFields(bundle, Boolean(token));
  const configured = missing.length === 0;
  const smsConfigured = Boolean(bundle.smsFrom);
  const serviceStatus = {} as Record<FinnotechServiceKey, FinnotechServiceStatus>;
  for (const key of FINNOTECH_SERVICE_KEYS) {
    const serviceConfigured = key === "smsOtp" ? configured && smsConfigured : configured;
    serviceStatus[key] = {
      contractConfirmed: !finnotechContractPending(key),
      contracted: finnotechServiceContracted(key),
      configured: serviceConfigured ? "yes" : "no",
      credentialCheck: "unknown",
      contractEntitlement: "unknown",
      serviceEnabled: bundle.services[key],
      operationalVerification: "unknown",
      state: baseState(key, bundle.services[key], serviceConfigured),
    };
  }
  const now = Date.now();
  return {
    storage: "vault",
    authMode: bundle.authMode,
    clientCredentialsFallback: bundle.clientCredentialsFallback,
    clientId: bundle.clientId,
    nidConfigured: CALLER_ID.test(bundle.nid),
    nidMasked: maskNid(bundle.nid),
    environment: bundle.environment || null,
    host: bundle.environment ? FINNOTECH_HOSTS[bundle.environment] : null,
    configVersion: state.version,
    credentialVersion: bundle.credentialVersion,
    secretConfigured: Boolean(bundle.clientSecret),
    accessTokenConfigured: Boolean(token),
    token: {
      source: token?.source ?? null,
      expiresAt: token?.expiresAt ? new Date(token.expiresAt).toISOString() : null,
      expired: token?.expiresAt ? token.expiresAt <= now : null,
      scopes: token?.scopes ?? null,
      refreshTokenConfigured: Boolean(token?.refreshToken),
    },
    refreshAvailable: Boolean(FINNOTECH_REFRESH_WIRE_PATH && token?.refreshToken && bundle.clientSecret),
    missingFields: missing,
    secureStorageReady: true,
    services: bundle.services,
    serviceStatus,
    smsFrom: bundle.smsFrom,
    templateId: bundle.templateId,
    smsConfigured,
    configured,
    credentialCheck: "unknown",
    entitled: "unknown",
    operational: "unknown",
    updatedAt: bundle.updatedAt || null,
  };
}

export function hostForEnvironment(environment: string): string | null {
  if (environment === "production" || environment === "sandbox") {
    return FINNOTECH_HOSTS[environment];
  }
  return null;
}

export function isApprovedFinnotechHost(host: string): boolean {
  return host === FINNOTECH_HOSTS.production || host === FINNOTECH_HOSTS.sandbox;
}

/** Reads the bundle from Vault on every call; never returns secret or token values. */
export async function getFinnotechPublicSettings(): Promise<FinnotechPublicSettings> {
  if (!storageReady()) {
    const view = toPublic({ bundle: emptyBundle(), version: 0, token: null, tokensVersion: 0 });
    return { ...view, secureStorageReady: false, secureStorageMessage: "ذخیره‌سازی امن فین‌تک (Vault) پیکربندی نشده است." };
  }
  return toPublic(await readState());
}

/** Client-credentials material for the connection check. Server-side only. */
export async function loadFinnotechSecrets(): Promise<{
  clientId: string;
  secret: string;
  nid: string;
  environment: FinnotechEnvironment;
  configVersion: number;
  credentialVersion: number;
  services: Record<FinnotechServiceKey, boolean>;
} | null> {
  const { bundle, version } = await readState();
  if (!bundle.clientId || !bundle.nid || !bundle.environment || !bundle.clientSecret) return null;
  return {
    clientId: bundle.clientId,
    secret: bundle.clientSecret,
    nid: bundle.nid,
    environment: bundle.environment,
    configVersion: version,
    credentialVersion: bundle.credentialVersion,
    services: bundle.services,
  };
}

/** Token state for validation and refresh. Server-side only. */
export async function loadFinnotechTokenState(): Promise<{
  environment: FinnotechEnvironment | "";
  clientId: string;
  secret: string;
  credentialVersion: number;
  token: FinnotechEffectiveToken | null;
}> {
  const { bundle, token } = await readState();
  return {
    environment: bundle.environment,
    clientId: bundle.clientId,
    secret: bundle.clientSecret,
    credentialVersion: bundle.credentialVersion,
    token,
  };
}

/** Writes a refreshed token with check-and-set; false when another writer rotated first. */
export async function storeRotatedFinnotechToken(expectedCas: number, record: FinnotechTokenRecord): Promise<boolean> {
  try {
    await vault().write(`${prefix()}/${TOKENS_PATH}`, record, expectedCas);
    return true;
  } catch (err) {
    if (err instanceof VaultKvError && err.message === "VAULT_CAS_CONFLICT") return false;
    throw err;
  }
}

const TOKEN_PATTERN = /^[\x21-\x7e]{8,8192}$/;

function validSecretValue(value: string, max: number): boolean {
  return value.length > 0 && value.length <= max && /^[\x21-\x7e]+$/.test(value);
}

export async function updateFinnotechSettings(input: {
  actorId: string;
  ipAddress?: string;
  authMode?: FinnotechAuthMode;
  /** Undefined keeps the stored setting. */
  clientCredentialsFallback?: boolean;
  clientId: string;
  nid?: string;
  environment: FinnotechEnvironment | "";
  host?: string;
  secret?: string;
  accessToken?: string;
  refreshToken?: string;
  smsFrom?: string;
  templateId?: string;
  services: Record<FinnotechServiceKey, boolean>;
  expectedVersion?: number;
  /** Required when a new value would replace stored credential material. */
  replaceCredentials?: boolean;
}): Promise<FinnotechPublicSettings> {
  if (!storageReady()) throw new Error("FINNOTECH_STORAGE_UNCONFIGURED");
  const state = await readState();
  const current = state.bundle;
  if (state.version > 0 && input.expectedVersion !== state.version) {
    throw new Error("FINNOTECH_UPDATE_CONFLICT");
  }
  const clientId = input.clientId.trim();
  if (clientId.length > 128 || /\s/.test(clientId)) throw new Error("FINNOTECH_CLIENT_ID_INVALID");
  let nid = current.nid;
  if (typeof input.nid === "string" && input.nid.trim().length > 0) {
    if (!CALLER_ID.test(input.nid.trim())) throw new Error("FINNOTECH_NID_INVALID");
    nid = input.nid.trim();
  }
  const environment = input.environment;
  if (environment && !(environment in FINNOTECH_HOSTS)) throw new Error("FINNOTECH_ENVIRONMENT_INVALID");
  if (typeof input.host === "string" && input.host.trim()) {
    const derived = environment ? FINNOTECH_HOSTS[environment] : "";
    if (!isApprovedFinnotechHost(input.host.trim()) || input.host.trim() !== derived) {
      throw new Error("FINNOTECH_HOST_INVALID");
    }
  }
  const authMode: FinnotechAuthMode = input.authMode === "direct_token" ? "direct_token" : input.authMode === "client_credentials" ? "client_credentials" : current.authMode;

  const secret = typeof input.secret === "string" ? input.secret.trim() : "";
  const accessToken = typeof input.accessToken === "string" ? input.accessToken.trim() : "";
  const refreshToken = typeof input.refreshToken === "string" ? input.refreshToken.trim() : "";
  if (secret && !validSecretValue(secret, 512)) throw new Error("FINNOTECH_SECRET_INVALID");
  if (accessToken && !TOKEN_PATTERN.test(accessToken)) throw new Error("FINNOTECH_ACCESS_TOKEN_INVALID");
  if (refreshToken && !TOKEN_PATTERN.test(refreshToken)) throw new Error("FINNOTECH_REFRESH_TOKEN_INVALID");

  // Write-only fields: an empty value keeps what is stored. Replacing stored material, or the
  // client ID it belongs to, needs an explicit confirmation from the operator.
  const replaced: string[] = [];
  if (secret && current.clientSecret && secret !== current.clientSecret) replaced.push("clientSecret");
  if (accessToken && current.accessToken && accessToken !== current.accessToken) replaced.push("accessToken");
  if (refreshToken && current.refreshToken && refreshToken !== current.refreshToken) replaced.push("refreshToken");
  if (current.clientId && clientId !== current.clientId && (current.clientSecret || current.accessToken)) {
    replaced.push("clientId");
  }
  if (replaced.length > 0 && input.replaceCredentials !== true) {
    throw new Error("FINNOTECH_REPLACE_CONFIRMATION_REQUIRED");
  }

  const services = { ...EMPTY_SERVICES };
  for (const key of FINNOTECH_SERVICE_KEYS) {
    if (input.services[key] === true && finnotechContractPending(key)) {
      throw new Error("FINNOTECH_SERVICE_CONTRACT_PENDING");
    }
    services[key] = input.services[key] === true;
  }

  const nextAccess = accessToken || current.accessToken;
  const claims = accessToken ? decodeTokenClaims(accessToken) : null;
  const clientCredentialsFallback =
    typeof input.clientCredentialsFallback === "boolean" ? input.clientCredentialsFallback : current.clientCredentialsFallback;
  const next: FinnotechBundle = {
    authMode,
    clientCredentialsFallback,
    clientId,
    clientSecret: secret || current.clientSecret,
    nid,
    environment,
    accessToken: nextAccess,
    refreshToken: refreshToken || current.refreshToken,
    accessTokenExpiresAt: claims ? claims.expiresAt : current.accessTokenExpiresAt,
    accessTokenScopes: claims ? claims.scopes : current.accessTokenScopes,
    smsFrom: sanitizeSender(input.smsFrom, current.smsFrom),
    templateId: sanitizeTemplate(input.templateId, current.templateId),
    services,
    credentialVersion: current.credentialVersion,
    updatedAt: new Date().toISOString(),
    updatedBy: input.actorId,
    operation: state.version === 0 ? "create" : "update",
    restoredFrom: null,
  };
  const materialChanged =
    next.authMode !== current.authMode ||
    next.clientId !== current.clientId ||
    next.clientSecret !== current.clientSecret ||
    next.nid !== current.nid ||
    next.environment !== current.environment ||
    next.accessToken !== current.accessToken ||
    next.refreshToken !== current.refreshToken;
  if (materialChanged) next.credentialVersion = current.credentialVersion + 1;
  // History shows a replacement of stored connection material distinctly from routine edits.
  if (materialChanged && state.version > 0 && current.credentialVersion > 0) next.operation = "replace";

  let version: number;
  try {
    version = await vault().write(`${prefix()}/${CONFIG_PATH}`, next as unknown as Record<string, unknown>, state.version);
  } catch (err) {
    if (err instanceof VaultKvError && err.message === "VAULT_CAS_CONFLICT") throw new Error("FINNOTECH_UPDATE_CONFLICT");
    throw err;
  }
  const changedFields = (
    [
      ["clientSecret", Boolean(secret) && secret !== current.clientSecret],
      ["accessToken", Boolean(accessToken) && accessToken !== current.accessToken],
      ["refreshToken", Boolean(refreshToken) && refreshToken !== current.refreshToken],
      ["clientId", clientId !== current.clientId],
      ["nid", nid !== current.nid],
      ["environment", environment !== current.environment],
      ["authMode", authMode !== current.authMode],
      ["clientCredentialsFallback", clientCredentialsFallback !== current.clientCredentialsFallback],
    ] as const
  )
    .filter(([, changed]) => changed)
    .map(([name]) => name);
  await auditWriter({
    adminActorId: input.actorId,
    action: replaced.length ? "admin.finnotech.replace" : "admin.finnotech.update",
    status: "success",
    targetResourceId: "finnotech:default",
    ipAddress: input.ipAddress,
    detail: {
      settingsVersion: version,
      generation: next.credentialVersion,
      mode: next.authMode,
      changedFields,
      environment: next.environment || "unset",
      services: next.services,
      senderConfigured: Boolean(next.smsFrom),
      templateConfigured: Boolean(next.templateId),
    },
  }).catch(reportLostRecord("admin.finnotech.write"));
  return toPublic({
    ...state,
    bundle: next,
    version,
    token: materialChanged ? effectiveToken(next, null, state.tokensVersion) : state.token,
  });
}

/**
 * Restores an earlier bundle version as a new version (check-and-set against the current one).
 * The restored bundle starts a new credential generation so no cached or rotated token from the
 * replaced generation is reused; contract-pending toggles stay off.
 */
export async function rollbackFinnotechSettings(input: {
  actorId: string;
  ipAddress?: string;
  version: number;
  expectedVersion: number;
}): Promise<FinnotechPublicSettings> {
  if (!storageReady()) throw new Error("FINNOTECH_STORAGE_UNCONFIGURED");
  const state = await readState();
  if (input.expectedVersion !== state.version) throw new Error("FINNOTECH_UPDATE_CONFLICT");
  if (!Number.isInteger(input.version) || input.version <= 0 || input.version >= state.version) {
    throw new Error("FINNOTECH_ROLLBACK_INVALID");
  }
  let target: FinnotechBundle;
  try {
    const old = await vault().read(`${prefix()}/${CONFIG_PATH}`, input.version);
    if (!old) throw new Error("FINNOTECH_ROLLBACK_INVALID");
    target = parseBundle(old.data);
  } catch (err) {
    if (err instanceof VaultKvError && err.message === "VAULT_VERSION_UNAVAILABLE") throw new Error("FINNOTECH_ROLLBACK_INVALID");
    throw err;
  }
  for (const key of FINNOTECH_SERVICE_KEYS) if (finnotechContractPending(key)) target.services[key] = false;
  const next: FinnotechBundle = {
    ...target,
    credentialVersion: state.bundle.credentialVersion + 1,
    updatedAt: new Date().toISOString(),
    updatedBy: input.actorId,
    operation: "rollback",
    restoredFrom: input.version,
  };
  let version: number;
  try {
    version = await vault().write(`${prefix()}/${CONFIG_PATH}`, next as unknown as Record<string, unknown>, state.version);
  } catch (err) {
    if (err instanceof VaultKvError && err.message === "VAULT_CAS_CONFLICT") throw new Error("FINNOTECH_UPDATE_CONFLICT");
    throw err;
  }
  await auditWriter({
    adminActorId: input.actorId,
    action: "admin.finnotech.rollback",
    status: "success",
    targetResourceId: "finnotech:default",
    ipAddress: input.ipAddress,
    detail: { settingsVersion: version, restoredFrom: input.version, generation: next.credentialVersion },
  }).catch(reportLostRecord("admin.finnotech.write"));
  return toPublic({ ...state, bundle: next, version, token: effectiveToken(next, null, state.tokensVersion) });
}

export type FinnotechHistoryEntry = {
  version: number;
  createdAt: string;
  operation: string;
  actorId: string;
  restoredFrom: number | null;
  authMode: FinnotechAuthMode | null;
  environment: FinnotechEnvironment | null;
  clientId: string;
  /** Names of fields that differ from the previous version; never values. */
  changedFields: string[];
  servicesEnabled: number;
  available: boolean;
  current: boolean;
};

/** Configuration versions from Vault metadata with non-secret summaries, newest first. */
export async function listFinnotechHistory(limit = 20): Promise<FinnotechHistoryEntry[]> {
  const kv = vault();
  const path = `${prefix()}/${CONFIG_PATH}`;
  const meta = await kv.metadata(path);
  if (!meta) return [];
  const window = meta.versions.slice(0, limit + 1);
  const bundles = new Map<number, FinnotechBundle | null>();
  for (const item of window) {
    if (item.deleted || item.destroyed) {
      bundles.set(item.version, null);
      continue;
    }
    try {
      const rec = await kv.read(path, item.version);
      bundles.set(item.version, rec ? parseBundle(rec.data) : null);
    } catch {
      bundles.set(item.version, null);
    }
  }
  const fields: Array<keyof FinnotechBundle> = [
    "authMode",
    "clientCredentialsFallback",
    "clientId",
    "clientSecret",
    "nid",
    "environment",
    "accessToken",
    "refreshToken",
    "smsFrom",
    "templateId",
  ];
  return window.slice(0, limit).map((item) => {
    const bundle = bundles.get(item.version) ?? null;
    const previous = bundles.get(item.version - 1) ?? null;
    const changed: string[] = [];
    if (bundle && previous) {
      for (const field of fields) if (bundle[field] !== previous[field]) changed.push(field);
      if (JSON.stringify(bundle.services) !== JSON.stringify(previous.services)) changed.push("services");
    }
    return {
      version: item.version,
      createdAt: item.createdTime,
      operation: bundle?.operation || "",
      actorId: bundle?.updatedBy || "",
      restoredFrom: bundle?.restoredFrom ?? null,
      authMode: bundle?.authMode ?? null,
      environment: bundle?.environment || null,
      clientId: bundle?.clientId ?? "",
      changedFields: changed,
      servicesEnabled: bundle ? FINNOTECH_SERVICE_KEYS.filter((k) => bundle.services[k]).length : 0,
      available: bundle != null,
      current: item.version === meta.currentVersion,
    };
  });
}

export function publicFinnotechError(err: unknown): { status: number; code: string; message: string } {
  const code = err instanceof Error ? err.message : "FINNOTECH_UPDATE_FAILED";
  if (code === "FINNOTECH_STORAGE_UNCONFIGURED" || code === "VAULT_UNCONFIGURED") {
    return { status: 503, code: "FINNOTECH_STORAGE_UNCONFIGURED", message: "ذخیره‌سازی امن فین‌تک (Vault) پیکربندی نشده است. اجرای استقرار را بررسی کنید." };
  }
  if (code === "VAULT_UNAVAILABLE") {
    return { status: 503, code, message: "Vault در دسترس نیست یا قفل است. تنظیمات فین‌تک تا رفع آن خوانده یا ذخیره نمی‌شود." };
  }
  if (code === "VAULT_LOGIN_FAILED" || code === "VAULT_FORBIDDEN") {
    return { status: 503, code, message: "دسترسی پنل به Vault پذیرفته نشد. نقش AppRole فین‌تک باید دوباره تأمین شود." };
  }
  if (code === "VAULT_RESPONSE_INVALID") {
    return { status: 503, code, message: "پاسخ Vault معتبر نبود. صفحه را دوباره بارگذاری کنید و مقدارهای فعلی را بررسی کنید." };
  }
  if (code === "VAULT_WRITE_UNCONFIRMED") {
    return { status: 503, code, message: PANEL_OUTCOME_UNKNOWN };
  }
  if (code === "FINNOTECH_UPDATE_CONFLICT") {
    return { status: 409, code, message: "تنظیمات هم‌زمان تغییر کرده است. صفحه را دوباره بارگذاری کنید." };
  }
  if (code === "FINNOTECH_REPLACE_CONFIRMATION_REQUIRED") {
    return {
      status: 409,
      code,
      message: "برای جایگزینی اطلاعات اتصال ذخیره‌شده، گزینهٔ «جایگزینی اطلاعات اتصال» را تأیید کنید.",
    };
  }
  if (code === "FINNOTECH_ROLLBACK_INVALID") {
    return { status: 400, code, message: "این نسخه برای بازگردانی در دسترس نیست." };
  }
  if (code === "FINNOTECH_SERVICE_CONTRACT_PENDING") {
    return {
      status: 400,
      code,
      message: "این سرویس تا تأیید قرارداد یا مستندات فین‌تک قابل فعال‌سازی نیست.",
    };
  }
  const fieldMessages: Record<string, string> = {
    FINNOTECH_NID_INVALID: "کد ملی باید ۱۰ رقم و شناسهٔ ملی شرکت ۱۱ رقم باشد.",
    FINNOTECH_CLIENT_ID_INVALID: "شناسه برنامه معتبر نیست.",
    FINNOTECH_ENVIRONMENT_INVALID: "محیط انتخاب‌شده معتبر نیست.",
    FINNOTECH_HOST_INVALID: "میزبان فین‌تک باید از محیط انتخاب‌شده مشتق شود.",
    FINNOTECH_SECRET_INVALID: "گذرواژه برنامه معتبر نیست (فاصله یا نویسهٔ نامعتبر).",
    FINNOTECH_ACCESS_TOKEN_INVALID: "توکن دسترسی معتبر نیست (فاصله یا نویسهٔ نامعتبر).",
    FINNOTECH_REFRESH_TOKEN_INVALID: "توکن تمدید معتبر نیست (فاصله یا نویسهٔ نامعتبر).",
    FINNOTECH_SENDER_INVALID: "سرشماره پیامک معتبر نیست.",
    FINNOTECH_TEMPLATE_INVALID: "شناسه قالب پیامک معتبر نیست.",
  };
  if (fieldMessages[code]) return { status: 400, code, message: fieldMessages[code] };
  return { status: 500, code: "FINNOTECH_UPDATE_FAILED", message: PANEL_OUTCOME_UNKNOWN };
}

function sanitizeSender(value: string | undefined, current: string): string {
  if (typeof value !== "string") return current;
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed.length > 32 || /[\s\r\n]/.test(trimmed)) throw new Error("FINNOTECH_SENDER_INVALID");
  return trimmed;
}

function sanitizeTemplate(value: string | undefined, current: string): string {
  if (typeof value !== "string") return current;
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed.length > 64 || /\s/.test(trimmed)) throw new Error("FINNOTECH_TEMPLATE_INVALID");
  return trimmed;
}
