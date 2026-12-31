import { randomUUID } from "crypto";
import {
  FINNOTECH_REFRESH_WIRE_PATH,
  FINNOTECH_SERVICE_SCOPES,
  buildClientCredentialRefreshBody,
  finnotechContractPending,
  invalidateFinnotechRuntimeConfig,
  loadFinnotechRuntimeConfig,
  storeRotatedFinnotechToken,
  type FinnotechRuntimeConfig,
  type FinnotechServiceKey,
} from "@hamsu/shared";
import {
  forgetIdentityFinnotechToken,
  identityFinnotechServiceReady,
  readIdentityFinnotechToken,
  rememberIdentityFinnotechToken,
} from "../finnotech-runtime";

/**
 * Finnotech adapters for identity-service (D-139, D-140).
 *
 * Request builders and response parsers follow the extracted public OpenAPI operations
 * (`https://docs.finnotech.ir/openapi-public.json`, 2026-12-18, SHA256
 * d57fa3e1c478528d3922dda67fb91f15abfe20b903a6e3d4ee3204a1a62b0db3). Every call is gated by
 * the Admin-managed Vault configuration, the per-service toggle and a token whose scope list
 * (when known) includes the operation scope. Track IDs are generated server-side for correlation only.
 * Nothing here logs request data, tokens, secrets, identity data, videos or OTP codes.
 */

/** D-118 / D-140: Visual KYC video maximum. */
export const VISUAL_KYC_VIDEO_MAX_BYTES = 5 * 1024 * 1024;

const JSON_TIMEOUT_MS = 15_000;
const UPLOAD_TIMEOUT_MS = 60_000;

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

let fetchImpl: FetchLike = (input, init) => fetch(input, init);

/** Test hook. Production uses the global fetch. */
export function setFinnotechKycFetch(next: FetchLike | null): void {
  fetchImpl = next ?? ((input, init) => fetch(input, init));
}

/** The service is disabled, unconfigured, or the token lacks the operation scope. */
export class FinnotechServiceUnavailable extends Error {
  constructor(readonly reason: "not_enabled" | "token_rejected" | "token_expired" | "contract_pending") {
    super(`FINNOTECH_${reason.toUpperCase()}`);
  }
}

/**
 * Parsed provider envelope. `done` means HTTP 2xx with `status=DONE` and an object `result`.
 * `failed` is a well-formed provider refusal (`status=FAILED` or a 4xx body with `error`).
 * `malformed` is any other body. `transport` is a network error, timeout, 5xx or a 401 (our
 * credential was not accepted: an integration fault, never evidence about the applicant). The same holds for 402, 403 and
 * 429: credit, permission or rate of our own account.
 */
type Envelope =
  | { kind: "done"; result: Record<string, unknown> }
  | { kind: "failed"; errorCode: string | null; httpStatus: number }
  | { kind: "malformed" }
  | { kind: "transport" };

export type ShahkarOutcome = {
  outcome: "matched" | "mismatched" | "indeterminate" | "technical_failure";
  trackId: string;
};

export type FinnotextOutcome = { accepted: boolean; trackId: string };

/** Provider evidence for human review (D-119). Numeric scores are exact decimal strings. */
export type VisualKycEvidence = {
  faceVerification: string | null;
  liveness: string | null;
  speechSimilarity: string | null;
  printLiveness: string | null;
  replayLiveness: string | null;
  trackingCode: string | null;
};

export type VisualKycOutcome =
  | { outcome: "result_stored"; trackId: string; evidence: VisualKycEvidence }
  /** A well-formed refusal: nothing was compared. */
  | { outcome: "refused"; trackId: string }
  | { outcome: "temporarily_unavailable"; trackId: string };

/**
 * Outcome of a lookup operation. `not_conclusive` is a well-formed provider refusal.
 * Malformed or unusable bodies are `technical_failure`: temporary unavailability (D-120).
 */
export type LookupOutcome<T> =
  | { outcome: "found"; trackId: string; facts: T }
  | { outcome: "not_conclusive"; trackId: string; errorCode: string | null }
  | { outcome: "technical_failure"; trackId: string };

export type CompanyInfoFacts = {
  companyId: string | null;
  registrationNo: string | null;
  title: string | null;
  registrationDate: string | null;
  persianRegistrationDate: string | null;
  status: string | null;
  registrationTypeTitle: string | null;
};

export type BoardMembersFacts = {
  boardMembers: { nationalId: string; firstName: string | null; lastName: string | null; roleName: string | null }[];
  shareHolderCount: number;
};

export type SignatoryCategory = "obligatory" | "normal" | "obligatory_and_normal";

export type AuthorizedSignatoriesFacts = {
  companyTitle: string | null;
  newspaperDate: string | null;
  lastNewspaperDate: string | null;
  holders: { nationalId: string; name: string | null; title: string | null; category: SignatoryCategory }[];
};

export type MembershipMatchFacts = {
  isMatched: boolean;
  positions: { positionName: string | null; newspaperDate: string | null; newspaperNumber: string | null }[];
};

export type IdentificationInquiryFacts = {
  firstName: string | null;
  lastName: string | null;
  birthDate: string | null;
  deathStatus: string | null;
};

/**
 * Death-status inquiry evidence. `alive`/`deceased` mirror the provider text exactly; any other
 * text is `unrecognized`. Evidence for human review only: no automatic rejection is derived (D-119).
 */
export type DeathStatusFacts = {
  status: "alive" | "deceased" | "unrecognized";
  providerText: string;
  registryTrackingCode: string | null;
};

/** Foreign-national identity inquiry evidence (`foreignerIdInquiry`), for human review only. */
export type ForeignerIdInquiryFacts = {
  firstName: string | null;
  lastName: string | null;
  fatherName: string | null;
  gender: string | null;
  nationality: string | null;
  documentTypeTitle: string | null;
  documentNumber: string | null;
};

export type OcrFacts = {
  docType: "national-card-front" | "national-card-back" | null;
  nationalCode: string | null;
  serial: string | null;
  birthDate: string | null;
  expirationDate: string | null;
};

/**
 * Converts the stored E.164 Iranian mobile into the provider's domestic form
 * (`09123456789` in the D-140 OpenAPI example). Other numbers are not sent.
 */
export function toIranianDomesticMobile(e164: string): string | null {
  const digits = e164.replace(/[^\d+]/g, "");
  const m = /^\+98(9\d{9})$/.exec(digits);
  return m ? `0${m[1]}` : null;
}

function decimalString(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value.trim())) return value.trim();
  return null;
}

function text(value: unknown, max = 200): string | null {
  if (typeof value === "string") return value.trim().slice(0, max) || null;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function list(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(record).filter((item): item is Record<string, unknown> => item != null) : [];
}

function isInteger(value: unknown): boolean {
  return typeof value === "number" && Number.isInteger(value);
}

async function readyConfig(service: FinnotechServiceKey): Promise<FinnotechRuntimeConfig> {
  if (finnotechContractPending(service) && !(await identityFinnotechServiceReady(service))) {
    throw new FinnotechServiceUnavailable("contract_pending");
  }
  if (!(await identityFinnotechServiceReady(service))) {
    throw new FinnotechServiceUnavailable("not_enabled");
  }
  // A Vault outage is a technical failure of this call only; nothing else in identity depends on it.
  const config = await loadFinnotechRuntimeConfig().catch(() => null);
  if (!config) throw new FinnotechServiceUnavailable("not_enabled");
  return config;
}

/** Validates a token envelope (D-139): `status=DONE`, a value, lifeTime in ms > 0, and the scope. */
export function parseTokenResponse(
  httpOk: boolean,
  payload: unknown,
  scope: string,
): { value: string; lifeTimeMs: number; refreshToken: string | null } | null {
  const body = record(payload);
  const result = record(body?.result);
  const value = result?.value;
  const scopes = result?.scopes;
  // A returned scope list must include the operation scope; an absent list is "unknown" (D-139).
  const scopeRefused = Array.isArray(scopes)
    ? !scopes.includes(scope)
    : typeof scopes === "string" && scopes !== scope;
  const lifeTimeMs = Number(result?.lifeTime);
  if (
    !httpOk ||
    body?.status !== "DONE" ||
    typeof value !== "string" ||
    !value ||
    scopeRefused ||
    !Number.isFinite(lifeTimeMs) ||
    lifeTimeMs <= 0
  ) {
    return null;
  }
  return { value, lifeTimeMs, refreshToken: typeof result?.refreshToken === "string" ? result.refreshToken : null };
}

export { FINNOTECH_REFRESH_WIRE_PATH, buildClientCredentialRefreshBody };

/** Stored tokens the provider refused, per credential generation and token entry version. */
const refusedStoredTokens = new Set<string>();
const refreshing = new Map<string, Promise<string>>();

function storedTokenKey(config: FinnotechRuntimeConfig): string {
  return `${config.credentialVersion}|${config.token?.tokensVersion ?? 0}`;
}

function storedTokenUsable(config: FinnotechRuntimeConfig, scope: string): boolean {
  const token = config.token;
  if (!token || refusedStoredTokens.has(storedTokenKey(config))) return false;
  if (token.scopes && !token.scopes.includes(scope)) return false;
  return token.expiresAt == null || token.expiresAt - 30_000 > Date.now();
}

/**
 * Renews an expired direct token through the refresh contract once the owner has approved its
 * wire path. Concurrent callers share one request; the result is stored with check-and-set, and a
 * lost race adopts the token the winner stored.
 */
async function refreshStoredToken(config: FinnotechRuntimeConfig, scope: string): Promise<string> {
  const token = config.token;
  if (!FINNOTECH_REFRESH_WIRE_PATH || !token?.refreshToken || !config.secret) {
    throw new FinnotechServiceUnavailable("token_expired");
  }
  const key = storedTokenKey(config);
  const pending = refreshing.get(key);
  if (pending) return pending;
  const work = (async () => {
    let response: Response;
    try {
      response = await fetchImpl(`${config.host}${FINNOTECH_REFRESH_WIRE_PATH}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          Authorization: `Basic ${Buffer.from(`${config.clientId}:${config.secret}`).toString("base64")}`,
        },
        body: JSON.stringify(buildClientCredentialRefreshBody(token.refreshToken)),
        signal: AbortSignal.timeout(JSON_TIMEOUT_MS),
      });
    } catch {
      throw new FinnotechServiceUnavailable("token_rejected");
    }
    const parsed = parseTokenResponse(response.ok, await response.json().catch(() => null), scope);
    if (!parsed) throw new FinnotechServiceUnavailable("token_rejected");
    const stored = await storeRotatedFinnotechToken(token.tokensCas, {
      credentialVersion: config.credentialVersion,
      accessToken: parsed.value,
      refreshToken: parsed.refreshToken ?? token.refreshToken,
      expiresAt: Date.now() + parsed.lifeTimeMs,
      scopes: token.scopes,
      source: "identity_refresh",
      rotatedAt: new Date().toISOString(),
    }).catch(() => false);
    if (stored) return parsed.value;
    // Another process rotated first: its token supersedes ours (the refresh token may be single-use).
    const latest = await loadFinnotechRuntimeConfig().catch(() => null);
    if (latest && latest.credentialVersion === config.credentialVersion && storedTokenUsable(latest, scope)) {
      return latest.token!.accessToken;
    }
    throw new FinnotechServiceUnavailable("token_rejected");
  })().finally(() => refreshing.delete(key));
  refreshing.set(key, work);
  return work;
}

/**
 * Bearer token for one scope. Direct-token mode uses the Admin-entered (or rotated) token until it
 * expires or is refused, then refreshes when an approved refresh path exists; it falls back to
 * client credentials only when the Admin enabled `clientCredentialsFallback`.
 * Client-credentials mode acquires a token per scope. Never logs the secret or any token.
 */
async function accessToken(config: FinnotechRuntimeConfig, scope: string): Promise<string> {
  const cached = readIdentityFinnotechToken({
    credentialVersion: config.credentialVersion,
    environment: config.environment,
    scope,
  });
  if (cached) return cached;

  if (config.authMode === "direct_token" && config.token) {
    if (storedTokenUsable(config, scope)) return config.token.accessToken;
    const expired = config.token.expiresAt != null && config.token.expiresAt - 30_000 <= Date.now();
    if (expired && FINNOTECH_REFRESH_WIRE_PATH && config.token.refreshToken && config.secret) {
      return refreshStoredToken(config, scope);
    }
  }
  // No implicit switch of authentication method: direct-token mode stops here unless allowed.
  if (config.authMode === "direct_token" && !config.clientCredentialsFallback) {
    throw new FinnotechServiceUnavailable("token_expired");
  }
  if (!config.secret || !config.nid) throw new FinnotechServiceUnavailable("token_expired");

  let response: Response;
  try {
    response = await fetchImpl(`${config.host}/dev/v2/oauth2/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Basic ${Buffer.from(`${config.clientId}:${config.secret}`).toString("base64")}`,
      },
      body: JSON.stringify({ grant_type: "client_credentials", nid: config.nid, scopes: scope }),
      signal: AbortSignal.timeout(JSON_TIMEOUT_MS),
    });
  } catch {
    throw new FinnotechServiceUnavailable("token_rejected");
  }
  const parsed = parseTokenResponse(response.ok, await response.json().catch(() => null), scope);
  if (!parsed) throw new FinnotechServiceUnavailable("token_rejected");
  const lifeTimeMs = parsed.lifeTimeMs;
  // Renew before expiry: a new client-credentials token is acquired.
  const expiresAt = Date.now() + (lifeTimeMs > 60_000 ? lifeTimeMs - 30_000 : lifeTimeMs / 2);
  rememberIdentityFinnotechToken({
    credentialVersion: config.credentialVersion,
    environment: config.environment,
    scope,
    value: parsed.value,
    expiresAt,
  });
  return parsed.value;
}

/** Builds `{host}{path}?{query}` with the configured client ID. Query values stay strings. */
export function clientPath(
  config: Pick<FinnotechRuntimeConfig, "host" | "clientId">,
  suffix: string,
  query: Record<string, string>,
): string {
  const params = new URLSearchParams(query);
  return `${config.host}${suffix.replace("{clientId}", encodeURIComponent(config.clientId))}?${params}`;
}

/** Path-only builder kept for KYB contract tests (D-140 §4). */
export function kybRequestPath(
  operation: "companyInfo" | "boardMembers" | "authorizedSignatories",
  clientId: string,
  companyId: string,
): string {
  return `/kyb/v2/clients/${encodeURIComponent(clientId)}/${operation}?${new URLSearchParams({ companyId })}`;
}

async function readEnvelope(response: Response): Promise<Envelope> {
  if (response.status >= 500 || [402, 403, 429].includes(response.status)) return { kind: "transport" };
  const body = record(await response.json().catch(() => null));
  if (!body) return { kind: "malformed" };
  const result = record(body.result);
  if (response.ok && body.status === "DONE" && result) return { kind: "done", result };
  const error = record(body.error);
  if (body.status === "FAILED" || error) {
    return { kind: "failed", errorCode: text(error?.code, 64), httpStatus: response.status };
  }
  return { kind: "malformed" };
}

/**
 * Sends one bearer request. A 401 evicts the cached token so the next call acquires a new
 * one; the request itself is not replayed.
 */
async function call(
  config: FinnotechRuntimeConfig,
  service: FinnotechServiceKey,
  url: string,
  init: { method: "GET" | "POST"; body?: BodyInit; json?: boolean; timeoutMs?: number },
): Promise<Envelope> {
  const scope = FINNOTECH_SERVICE_SCOPES[service];
  const token = await accessToken(config, scope);
  const headers: Record<string, string> = { Accept: "application/json", Authorization: `Bearer ${token}` };
  if (init.json) headers["Content-Type"] = "application/json";
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: init.method,
      headers,
      body: init.body,
      signal: AbortSignal.timeout(init.timeoutMs ?? JSON_TIMEOUT_MS),
    });
  } catch {
    return { kind: "transport" };
  }
  if (response.status === 401) {
    forgetIdentityFinnotechToken({ credentialVersion: config.credentialVersion, environment: config.environment, scope });
    if (config.token && token === config.token.accessToken) {
      refusedStoredTokens.add(storedTokenKey(config));
      invalidateFinnotechRuntimeConfig();
    }
    return { kind: "transport" };
  }
  return readEnvelope(response);
}

/**
 * Shahkar ownership match (D-140 §1). Only `status=DONE` with `result.isValid`
 * true or false is conclusive. Every other body is indeterminate.
 */
export async function shahkarVerify(input: {
  mobileE164: string;
  nationalCode: string;
}): Promise<ShahkarOutcome> {
  const config = await readyConfig("shahkar");
  const trackId = randomUUID();
  const mobile = toIranianDomesticMobile(input.mobileE164);
  if (!mobile) return { outcome: "indeterminate", trackId };
  const env = await call(
    config,
    "shahkar",
    clientPath(config, "/facility/v2/clients/{clientId}/shahkar/verify", {
      mobile,
      nationalCode: input.nationalCode,
      trackId,
    }),
    { method: "GET" },
  );
  if (env.kind === "transport") return { outcome: "technical_failure", trackId };
  if (env.kind !== "done") return { outcome: "indeterminate", trackId };
  if (env.result.isValid === true) return { outcome: "matched", trackId };
  if (env.result.isValid === false) return { outcome: "mismatched", trackId };
  return { outcome: "indeterminate", trackId };
}

/**
 * Finnotext delivery (D-139 §1, D-140 §2). Acceptance is not possession.
 * `numberOfRecords` and `numberOfParts` must be integers when present. A timeout is not retried.
 */
export async function sendFinnotextOtp(input: {
  mobileE164: string;
  message: string;
}): Promise<FinnotextOutcome> {
  const config = await readyConfig("smsOtp");
  const trackId = randomUUID();
  const to = toIranianDomesticMobile(input.mobileE164);
  if (!to || !config.smsFrom) return { accepted: false, trackId };
  const payload: Record<string, string> = { from: config.smsFrom, to, message: input.message };
  if (config.templateId) payload.templateId = config.templateId;
  const env = await call(
    config,
    "smsOtp",
    clientPath(config, "/facility/v2/clients/{clientId}/finnotextOtp", { trackId }),
    { method: "POST", body: JSON.stringify(payload), json: true },
  );
  if (env.kind !== "done") return { accepted: false, trackId };
  const { numberOfRecords, numberOfParts } = env.result;
  const wellFormed =
    (numberOfRecords === undefined || isInteger(numberOfRecords)) &&
    (numberOfParts === undefined || isInteger(numberOfParts));
  return { accepted: wellFormed, trackId };
}

/**
 * Live video comparison (D-118, D-140 §3). Scores are evidence for human review only.
 * Provider failure or a malformed body is temporary unavailability, never a rejection (D-120).
 */
export async function compareLiveVideoWithNationalCard(input: {
  video: Buffer;
  contentType: string;
  nationalCode: string;
  birthDate: string;
  serialNumber: string;
  speechText?: string;
}): Promise<VisualKycOutcome> {
  const config = await readyConfig("visualKyc");
  const trackId = randomUUID();
  const form = new FormData();
  form.append("video", new Blob([new Uint8Array(input.video)], { type: input.contentType }), "kyc-video");
  form.append("nationalCode", input.nationalCode);
  form.append("birthDate", input.birthDate);
  form.append("serialNumber", input.serialNumber);
  if (input.speechText) form.append("speechText", input.speechText);
  const env = await call(
    config,
    "visualKyc",
    clientPath(config, "/kyc/v2/clients/{clientId}/compareLiveVideoWithNationalCard", { trackId }),
    { method: "POST", body: form, timeoutMs: UPLOAD_TIMEOUT_MS },
  );
  if (env.kind === "failed") return { outcome: "refused", trackId };
  if (env.kind !== "done") return { outcome: "temporarily_unavailable", trackId };
  const r = env.result;
  const evidence: VisualKycEvidence = {
    faceVerification: decimalString(r.faceVerification),
    liveness: decimalString(r.liveness),
    speechSimilarity: decimalString(r.speechSimilarity),
    printLiveness: text(r.printLiveness, 64),
    replayLiveness: text(r.replayLiveness, 64),
    trackingCode: text(r.trackingCode, 64),
  };
  // The schema returns numeric faceVerification and liveness. Without them the result is not evidence.
  if (evidence.faceVerification == null || evidence.liveness == null) {
    return { outcome: "temporarily_unavailable", trackId };
  }
  return { outcome: "result_stored", trackId, evidence };
}

function lookupOutcome<T>(env: Envelope, trackId: string, parse: (r: Record<string, unknown>) => T | null): LookupOutcome<T> {
  if (env.kind === "failed") return { outcome: "not_conclusive", trackId, errorCode: env.errorCode };
  if (env.kind !== "done") return { outcome: "technical_failure", trackId };
  const facts = parse(env.result);
  return facts == null ? { outcome: "technical_failure", trackId } : { outcome: "found", trackId, facts };
}

/** KYB company information (`kybCompanyInfoGet`). `companyId` is the company national ID. */
export async function companyInfo(companyId: string): Promise<LookupOutcome<CompanyInfoFacts>> {
  const config = await readyConfig("companyInfo");
  const trackId = randomUUID();
  const env = await call(
    config,
    "companyInfo",
    clientPath(config, "/kyb/v2/clients/{clientId}/companyInfo", { companyId, trackId }),
    { method: "GET" },
  );
  return lookupOutcome(env, trackId, (r) => {
    const facts: CompanyInfoFacts = {
      companyId: text(r.companyId, 32),
      registrationNo: text(r.registrationNo, 64),
      title: text(r.title),
      registrationDate: text(r.registrationDate, 32),
      persianRegistrationDate: text(r.persianRegistrationDate, 32),
      status: text(r.status, 64),
      registrationTypeTitle: text(r.registrationTypeTitle, 120),
    };
    return facts.title || facts.registrationNo || facts.companyId ? facts : null;
  });
}

/** KYB board members (`kybBoardMembersGet`). Shareholders are counted, not stored. */
export async function boardMembers(companyId: string): Promise<LookupOutcome<BoardMembersFacts>> {
  const config = await readyConfig("boardMembers");
  const trackId = randomUUID();
  const env = await call(
    config,
    "boardMembers",
    clientPath(config, "/kyb/v2/clients/{clientId}/boardMembers", { companyId, trackId }),
    { method: "GET" },
  );
  return lookupOutcome(env, trackId, (r) => {
    if (!Array.isArray(r.boardMembers)) return null;
    return {
      boardMembers: list(r.boardMembers)
        .map((m) => ({
          nationalId: text(m.nationalId, 16) ?? "",
          firstName: text(m.firstName, 80),
          lastName: text(m.lastName, 80),
          roleName: text(m.roleName, 120),
        }))
        .filter((m) => m.nationalId),
      shareHolderCount: list(r.shareHolders).length,
    };
  });
}

/** KYB authorized signatories (`kybAuthorizedSignatoriesGet`). */
export async function authorizedSignatories(companyId: string): Promise<LookupOutcome<AuthorizedSignatoriesFacts>> {
  const config = await readyConfig("authorizedSignatories");
  const trackId = randomUUID();
  const env = await call(
    config,
    "authorizedSignatories",
    clientPath(config, "/kyb/v2/clients/{clientId}/authorizedSignatories", { companyId, trackId }),
    { method: "GET" },
  );
  return lookupOutcome(env, trackId, (r) => {
    const status = record(r.signholdersStatus);
    if (!status) return null;
    const holders: AuthorizedSignatoriesFacts["holders"] = [];
    const groups: [string, SignatoryCategory][] = [
      ["obligatorySignature", "obligatory"],
      ["normalSignature", "normal"],
      ["obligatoryAndNormalSignature", "obligatory_and_normal"],
    ];
    for (const [key, category] of groups) {
      for (const h of list(record(status[key])?.holders)) {
        const nationalId = text(h.nationalId, 16);
        if (nationalId) holders.push({ nationalId, name: text(h.name, 160), title: text(h.title, 120), category });
      }
    }
    return {
      companyTitle: text(r.companyTitle),
      newspaperDate: text(r.newspaperDate, 32),
      lastNewspaperDate: text(r.lastNewspaperDate, 32),
      holders,
    };
  });
}

/** KYB member match (`kybMatchLegalIdWithMembersGet`). A match is not signing authority. */
export async function matchLegalIdWithMembers(input: {
  nationalCode: string;
  legalId: string;
}): Promise<LookupOutcome<MembershipMatchFacts>> {
  const config = await readyConfig("membershipMatch");
  const trackId = randomUUID();
  const env = await call(
    config,
    "membershipMatch",
    clientPath(config, "/kyb/v2/clients/{clientId}/matchLegalIdWithMembers", {
      nationalCode: input.nationalCode,
      legalId: input.legalId,
      trackId,
    }),
    { method: "GET" },
  );
  return lookupOutcome(env, trackId, (r) => {
    if (typeof r.isMatched !== "boolean") return null;
    return {
      isMatched: r.isMatched,
      positions: list(r.positions).map((p) => ({
        positionName: text(p.positionName, 120),
        newspaperDate: text(p.rrkNewsPaperDate, 32),
        newspaperNumber: text(p.rrkNewsPaperNumber, 32),
      })),
    };
  });
}

/** Identification inquiry (`kycIdentificationInquiry`). Goes along with the video (identity-inquiry.ts). */
export async function identificationInquiry(input: {
  nationalCode: string;
  birthDate: string;
}): Promise<LookupOutcome<IdentificationInquiryFacts>> {
  const config = await readyConfig("identificationInquiry");
  const trackId = randomUUID();
  const env = await call(
    config,
    "identificationInquiry",
    clientPath(config, "/kyc/v2/clients/{clientId}/identificationInquiry", {
      nationalCode: input.nationalCode,
      birthDate: input.birthDate,
      trackId,
    }),
    { method: "GET" },
  );
  return lookupOutcome(env, trackId, (r) => {
    const facts = {
      firstName: text(r.firstName, 80),
      lastName: text(r.lastName, 80),
      birthDate: text(r.birthDate, 32),
      deathStatus: text(r.deathStatus, 32),
    };
    return facts.firstName || facts.lastName ? facts : null;
  });
}

/**
 * Death-status inquiry (`kyc:death-status-inquiry:get`). Query `nationalCode`, `birthDate`
 * (`yyyy/mm/dd`). The provider documents the service as unavailable 23:00–07:00; that is surfaced
 * as a technical failure by the provider, not enforced by a local clock (D-140 §3).
 */
export async function deathStatusInquiry(input: {
  nationalCode: string;
  birthDate: string;
}): Promise<LookupOutcome<DeathStatusFacts>> {
  const config = await readyConfig("deathStatusInquiry");
  const trackId = randomUUID();
  const env = await call(
    config,
    "deathStatusInquiry",
    clientPath(config, "/kyc/v2/clients/{clientId}/deathStatusInquiry", {
      nationalCode: input.nationalCode,
      birthDate: input.birthDate,
      trackId,
    }),
    { method: "GET" },
  );
  return lookupOutcome(env, trackId, (r) => {
    const providerText = text(r.deathStatus, 32);
    if (!providerText) return null;
    const status = providerText === "زنده" ? "alive" : providerText === "مرده" ? "deceased" : "unrecognized";
    return { status, providerText, registryTrackingCode: text(r.trackingCode, 64) };
  });
}

/** Foreign-national inquiry (`kyc:foreigner-id-inquiry:get`). Query `foreignerId`, `birthDate`. */
export async function foreignerIdInquiry(input: {
  foreignerId: string;
  birthDate: string;
}): Promise<LookupOutcome<ForeignerIdInquiryFacts>> {
  const config = await readyConfig("foreignerIdInquiry");
  const trackId = randomUUID();
  const env = await call(
    config,
    "foreignerIdInquiry",
    clientPath(config, "/kyc/v2/clients/{clientId}/foreignerIdInquiry", {
      foreignerId: input.foreignerId,
      birthDate: input.birthDate,
      trackId,
    }),
    { method: "GET" },
  );
  return lookupOutcome(env, trackId, (r) => {
    const facts: ForeignerIdInquiryFacts = {
      firstName: text(r.firstName, 80),
      lastName: text(r.lastName, 80),
      fatherName: text(r.fatherName, 80),
      gender: text(r.gender, 16),
      nationality: text(r.nationality, 80),
      documentTypeTitle: text(r.identificationDocumentTypeTitle, 120),
      documentNumber: text(r.identificationDocumentNumber, 32),
    };
    return facts.firstName || facts.lastName || facts.documentNumber ? facts : null;
  });
}

/** National-card OCR (`kycOcrVerificationPost`, jpg only). Prepared; never mandatory. */
export async function ocrNationalCard(input: {
  cardImage: Buffer;
  type: "uploadCardFront" | "uploadCardBack";
}): Promise<LookupOutcome<OcrFacts>> {
  const config = await readyConfig("ocr");
  const trackId = randomUUID();
  const form = new FormData();
  form.append("cardImage", new Blob([new Uint8Array(input.cardImage)], { type: "image/jpeg" }), "card.jpg");
  form.append("type", input.type);
  const env = await call(
    config,
    "ocr",
    clientPath(config, "/kyc/v2/clients/{clientId}/ocr", { trackId }),
    { method: "POST", body: form, timeoutMs: UPLOAD_TIMEOUT_MS },
  );
  return lookupOutcome(env, trackId, (r) => {
    const docType = r.docType === "national-card-front" || r.docType === "national-card-back" ? r.docType : null;
    return {
      docType,
      nationalCode: text(r.nationalCode, 16),
      serial: text(r.serial, 32),
      birthDate: text(r.birthDate, 32),
      expirationDate: text(r.expirationDate, 32),
    };
  });
}
