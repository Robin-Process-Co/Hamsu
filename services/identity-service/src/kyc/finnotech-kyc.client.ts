import { randomUUID } from "crypto";
import {
  FINNOTECH_SERVICE_SCOPES,
  loadFinnotechRuntimeConfig,
  type FinnotechRuntimeConfig,
  type FinnotechServiceKey,
} from "@hamsu/shared";
import {
  identityFinnotechServiceReady,
  readIdentityFinnotechToken,
  rememberIdentityFinnotechToken,
} from "../finnotech-runtime";

/** D-118 / D-140: Visual KYC video maximum. */
export const VISUAL_KYC_VIDEO_MAX_BYTES = 5 * 1024 * 1024;

const JSON_TIMEOUT_MS = 15_000;
const VIDEO_TIMEOUT_MS = 60_000;

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

let fetchImpl: FetchLike = (input, init) => fetch(input, init);

/** Test hook. Production uses the global fetch. */
export function setFinnotechKycFetch(next: FetchLike | null): void {
  fetchImpl = next ?? ((input, init) => fetch(input, init));
}

/** The service is disabled, unconfigured, or the token lacks the operation scope. */
export class FinnotechServiceUnavailable extends Error {
  constructor(readonly reason: "not_enabled" | "token_rejected") {
    super(`FINNOTECH_${reason.toUpperCase()}`);
  }
}

export type ShahkarOutcome = {
  outcome: "matched" | "mismatched" | "indeterminate" | "technical_failure";
  trackId: string;
};

export type FinnotextOutcome = { accepted: boolean; trackId: string };

/** Provider evidence for human review (D-119). Scores are kept as decimal strings. */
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
  | { outcome: "temporarily_unavailable"; trackId: string };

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

async function readyConfig(service: FinnotechServiceKey): Promise<FinnotechRuntimeConfig> {
  if (!(await identityFinnotechServiceReady(service))) {
    throw new FinnotechServiceUnavailable("not_enabled");
  }
  const config = await loadFinnotechRuntimeConfig();
  if (!config) throw new FinnotechServiceUnavailable("not_enabled");
  return config;
}

/**
 * Client-credentials token for one scope (D-139 verified token contract).
 * Refresh is not called (D-140 §5). Never logs the secret or the token.
 */
async function accessToken(config: FinnotechRuntimeConfig, scope: string): Promise<string> {
  const cached = readIdentityFinnotechToken({
    credentialVersion: config.credentialVersion,
    environment: config.environment,
    scope,
  });
  if (cached) return cached;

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
  const body = (await response.json().catch(() => null)) as {
    status?: string;
    result?: { value?: unknown; lifeTime?: unknown; scopes?: unknown };
  } | null;
  const value = body?.result?.value;
  const scopes = body?.result?.scopes;
  // A returned scope list must include the operation scope; an absent list is "unknown" (D-139).
  const scopeRefused = Array.isArray(scopes) ? !scopes.includes(scope) : typeof scopes === "string" && scopes !== scope;
  // lifeTime is milliseconds (D-139). A missing or non-positive value is rejected.
  const lifeTimeMs = Number(body?.result?.lifeTime);
  if (
    !response.ok ||
    body?.status !== "DONE" ||
    typeof value !== "string" ||
    !value ||
    scopeRefused ||
    !Number.isFinite(lifeTimeMs) ||
    lifeTimeMs <= 0
  ) {
    throw new FinnotechServiceUnavailable("token_rejected");
  }
  const expiresAt = Date.now() + (lifeTimeMs > 60_000 ? lifeTimeMs - 30_000 : lifeTimeMs / 2);
  rememberIdentityFinnotechToken({
    credentialVersion: config.credentialVersion,
    environment: config.environment,
    scope,
    value,
    expiresAt,
  });
  return value;
}

function clientPath(config: FinnotechRuntimeConfig, suffix: string, query: Record<string, string>): string {
  const params = new URLSearchParams(query);
  return `${config.host}${suffix.replace("{clientId}", encodeURIComponent(config.clientId))}?${params}`;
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
  const token = await accessToken(config, FINNOTECH_SERVICE_SCOPES.shahkar);
  let response: Response;
  try {
    response = await fetchImpl(
      clientPath(config, "/facility/v2/clients/{clientId}/shahkar/verify", {
        mobile,
        nationalCode: input.nationalCode,
        trackId,
      }),
      {
        method: "GET",
        headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(JSON_TIMEOUT_MS),
      },
    );
  } catch {
    return { outcome: "technical_failure", trackId };
  }
  if (!response.ok) return { outcome: "technical_failure", trackId };
  const body = (await response.json().catch(() => null)) as {
    status?: string;
    result?: { isValid?: unknown };
  } | null;
  if (body?.status !== "DONE") return { outcome: "indeterminate", trackId };
  if (body.result?.isValid === true) return { outcome: "matched", trackId };
  if (body.result?.isValid === false) return { outcome: "mismatched", trackId };
  return { outcome: "indeterminate", trackId };
}

/**
 * Finnotext delivery (D-139 §1, D-140 §2). Acceptance is not possession.
 * A timeout is not retried.
 */
export async function sendFinnotextOtp(input: {
  mobileE164: string;
  message: string;
}): Promise<FinnotextOutcome> {
  const config = await readyConfig("smsOtp");
  const trackId = randomUUID();
  const to = toIranianDomesticMobile(input.mobileE164);
  if (!to || !config.smsFrom) return { accepted: false, trackId };
  const token = await accessToken(config, FINNOTECH_SERVICE_SCOPES.smsOtp);
  const payload: Record<string, string> = { from: config.smsFrom, to, message: input.message };
  if (config.templateId) payload.templateId = config.templateId;
  try {
    const response = await fetchImpl(
      clientPath(config, "/facility/v2/clients/{clientId}/finnotextOtp", { trackId }),
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(JSON_TIMEOUT_MS),
      },
    );
    const body = (await response.json().catch(() => null)) as { status?: string } | null;
    return { accepted: response.ok && body?.status === "DONE", trackId };
  } catch {
    return { accepted: false, trackId };
  }
}

/**
 * Live video comparison (D-118, D-140 §3). Scores are stored as evidence only.
 * Provider failure is temporary unavailability, never a rejection (D-120).
 */
export async function compareLiveVideoWithNationalCard(input: {
  video: Buffer;
  contentType: string;
  nationalCode: string;
  birthDate: string;
  serialNumber: string;
}): Promise<VisualKycOutcome> {
  const config = await readyConfig("visualKyc");
  const trackId = randomUUID();
  const token = await accessToken(config, FINNOTECH_SERVICE_SCOPES.visualKyc);
  const form = new FormData();
  form.append("video", new Blob([new Uint8Array(input.video)], { type: input.contentType }), "kyc-video");
  form.append("nationalCode", input.nationalCode);
  form.append("birthDate", input.birthDate);
  form.append("serialNumber", input.serialNumber);
  let response: Response;
  try {
    response = await fetchImpl(
      clientPath(config, "/kyc/v2/clients/{clientId}/compareLiveVideoWithNationalCard", { trackId }),
      {
        method: "POST",
        headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
        body: form,
        signal: AbortSignal.timeout(VIDEO_TIMEOUT_MS),
      },
    );
  } catch {
    return { outcome: "temporarily_unavailable", trackId };
  }
  const body = (await response.json().catch(() => null)) as {
    status?: string;
    result?: Record<string, unknown>;
  } | null;
  if (!response.ok || body?.status !== "DONE" || !body.result) {
    return { outcome: "temporarily_unavailable", trackId };
  }
  const r = body.result;
  return {
    outcome: "result_stored",
    trackId,
    evidence: {
      faceVerification: decimalString(r.faceVerification),
      liveness: decimalString(r.liveness),
      speechSimilarity: decimalString(r.speechSimilarity),
      printLiveness: decimalString(r.printLiveness),
      replayLiveness: decimalString(r.replayLiveness),
      trackingCode: typeof r.trackingCode === "string" ? r.trackingCode.slice(0, 64) : null,
    },
  };
}

/**
 * KYB request paths (D-140 §4). Not called: no approved stored company
 * identifier exists yet, so company KYB stays manual review.
 */
export function kybRequestPath(
  operation: "companyInfo" | "boardMembers" | "authorizedSignatories",
  clientId: string,
  companyId: string,
): string {
  return `/kyb/v2/clients/${encodeURIComponent(clientId)}/${operation}?${new URLSearchParams({ companyId })}`;
}
