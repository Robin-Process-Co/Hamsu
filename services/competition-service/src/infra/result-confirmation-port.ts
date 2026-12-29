import { DomainError, unavailable } from "./errors";
import { forgetServiceToken, serviceToken } from "./service-token";

/**
 * The one-time code of a result confirmation (Decision D-291) is issued and checked by
 * identity-service (`Docs/proposals/trading-party-identity.md` §4.4). This service keeps the window,
 * the set and the result. A code passes through `check` once and is never stored, logged or put
 * into an error, an event or an idempotency record.
 */
export type ConfirmationRole = "organizer" | "winner";
export type ConfirmationRef = { confirmationId: string; role: ConfirmationRole; partyId: string };
export type Verified = { verifiedAt: string; authorityId: string | null; evidenceId: string | null; accountId: string | null };
export type IssuedCode =
  | { kind: "code"; requestId: string; sendOutcome: "accepted" | "unknown"; expiresAt: string | null; resendAvailableAt: string | null; attemptsLeft: number | null }
  /** Identity had already verified this confirmation; no message was sent. */
  | { kind: "verified"; verified: Verified };

export type ResultConfirmationPort = {
  /** Whether a code can be asked for at all. While false no confirmation window runs. */
  enabled(): boolean;
  issue(input: ConfirmationRef & { accountId: string }): Promise<IssuedCode>;
  check(input: ConfirmationRef & { accountId: string; requestId: string; code: string }): Promise<Verified>;
  /** Ends the open code of a confirmation and answers what identity verified, or null. Safe to repeat. */
  close(input: ConfirmationRef): Promise<Verified | null>;
};

const SCOPE = "hamsu-result-confirmation";
// The send may take up to 45 s on the identity side; check and close answer fast (architecture.md §3.1).
const CODE_TIMEOUT_MS = 50_000;
const TIMEOUT_MS = 5000;

/** Closed unless the setting is the literal "true" and the identity address is known. */
const featureOpen = () => process.env.RESULT_CONFIRMATION_ENABLED === "true" && !!process.env.IDENTITY_INTERNAL_URL;

/**
 * How often a held window or a waiting establishment is looked at again. A technical retry pace, not
 * a rule: `RESULT_CONFIRMATION_RETRY_SECONDS` may set it, and without it the pace is 300 s, so a
 * missing setting never refuses an allocation or stops a wait.
 */
export function confirmationRetrySeconds(): number {
  const value = Number(process.env.RESULT_CONFIRMATION_RETRY_SECONDS);
  return Number.isInteger(value) && value > 0 && value <= 86_400 ? value : 300;
}

const notAvailable = () => unavailable("CONFIRMATION_NOT_AVAILABLE", "The confirmation cannot be handled now");

/** Identity's refusal under this service's stable code. The texts carry nothing of the code or the number. */
const REFUSALS: Record<string, [string, number]> = {
  CODE_INVALID: ["CONFIRMATION_CODE_INVALID", 400],
  CONFIRMATION_MISMATCH: ["CONFIRMATION_MISMATCH", 409],
  CONFIRMER_CHANGED: ["CONFIRMER_CHANGED", 409],
  CODE_ATTEMPTS_EXCEEDED: ["CONFIRMATION_ATTEMPTS_EXCEEDED", 429],
  CODE_RESEND_TOO_EARLY: ["CONFIRMATION_RESEND_TOO_EARLY", 429],
  CODE_SEND_LIMIT: ["CONFIRMATION_SEND_LIMIT", 429],
  SMS_NOT_SENT: ["CONFIRMATION_SMS_NOT_SENT", 503],
};

function isoOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function refusal(status: number, body: unknown): DomainError {
  const raw = (body ?? {}) as Record<string, unknown>;
  const inner = (typeof raw.error === "object" && raw.error !== null ? raw.error : raw) as Record<string, unknown>;
  const code = typeof inner.code === "string" ? inner.code : "";
  const known = REFUSALS[code];
  const details: Record<string, unknown> = {};
  for (const key of ["retry_at", "resend_available_at"]) {
    const at = isoOrNull(inner[key]);
    if (at) details[key] = at;
  }
  const withDetails = Object.keys(details).length > 0 ? details : undefined;
  if (known && known[1] === status) return new DomainError(known[0], "The confirmation was refused", status, withDetails);
  // Who may confirm is identity's answer; its reason is a name, never a person's data.
  // A refused service client is a wrong setting of this service, never the person's fault.
  if (code === "SERVICE_CLIENT_REJECTED") return notAvailable();
  if (status === 403) return new DomainError("CONFIRMER_NOT_VERIFIED", "This account cannot confirm for this party", 403, /^[A-Z_]{3,64}$/.test(code) ? { reason: code } : undefined);
  return notAvailable();
}

function verifiedOf(body: unknown): Verified | null {
  const b = (body ?? {}) as Record<string, unknown>;
  const verifiedAt = isoOrNull(b.verified_at);
  if (!verifiedAt) return null;
  return {
    verifiedAt,
    authorityId: typeof b.authority_id === "string" ? b.authority_id : null,
    evidenceId: typeof b.evidence_id === "string" ? b.evidence_id : null,
    accountId: typeof b.account_id === "string" ? b.account_id : null,
  };
}

async function post(path: string, payload: Record<string, unknown>, timeoutMs: number): Promise<{ status: number; body: unknown } | "timeout"> {
  const base = process.env.IDENTITY_INTERNAL_URL;
  if (!base || !featureOpen()) throw notAvailable();
  let token: string;
  try {
    token = await serviceToken(SCOPE);
  } catch {
    throw notAvailable();
  }
  let res: Response;
  try {
    res = await fetch(`${base}/internal/identity/result-confirmation/${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return "timeout";
  }
  if (res.status === 401) forgetServiceToken(SCOPE);
  return { status: res.status, body: await res.json().catch(() => null) };
}

const wire = (ref: ConfirmationRef) => ({ confirmation_id: ref.confirmationId, role: ref.role, party_id: ref.partyId });

/** HTTP adapter. Closed unless `RESULT_CONFIRMATION_ENABLED` is the literal "true". */
export const httpResultConfirmationPort: ResultConfirmationPort = {
  enabled: featureOpen,

  async issue(input) {
    const result = await post("code", { ...wire(input), account_id: input.accountId }, CODE_TIMEOUT_MS);
    // The message may have left: a time-out is never reported as "not sent".
    if (result === "timeout") throw new DomainError("CONFIRMATION_SMS_OUTCOME_UNKNOWN", "The code may have been sent", 503);
    if (result.status !== 200) throw refusal(result.status, result.body);
    const b = (result.body ?? {}) as Record<string, unknown>;
    if (typeof b.request_id === "string" && b.request_id && (b.send_outcome === "accepted" || b.send_outcome === "unknown")) {
      return {
        kind: "code", requestId: b.request_id, sendOutcome: b.send_outcome, expiresAt: isoOrNull(b.expires_at),
        resendAvailableAt: isoOrNull(b.resend_available_at),
        attemptsLeft: typeof b.attempts_left === "number" && Number.isInteger(b.attempts_left) ? b.attempts_left : null,
      };
    }
    const verified = verifiedOf(b);
    if (!verified) throw notAvailable();
    return { kind: "verified", verified: { ...verified, accountId: verified.accountId ?? input.accountId } };
  },

  async check(input) {
    const result = await post("check", { ...wire(input), account_id: input.accountId, request_id: input.requestId, code: input.code }, TIMEOUT_MS);
    if (result === "timeout") throw notAvailable();
    if (result.status !== 200) throw refusal(result.status, result.body);
    const verified = verifiedOf(result.body);
    if (!verified) throw notAvailable();
    return { ...verified, accountId: verified.accountId ?? input.accountId };
  },

  async close(input) {
    const result = await post("close", wire(input), TIMEOUT_MS);
    if (result === "timeout" || result.status !== 200) throw notAvailable();
    const b = (result.body ?? {}) as Record<string, unknown>;
    if (!("verified" in b)) throw notAvailable();
    if (b.verified === null) return null;
    const verified = verifiedOf(b.verified);
    // A verification without the account that made it cannot be recorded as evidence.
    if (!verified || !verified.accountId) throw notAvailable();
    return verified;
  },
};

let port: ResultConfirmationPort = httpResultConfirmationPort;

export function resultConfirmationPort(): ResultConfirmationPort {
  return port;
}

/** Replaces the adapter in tests. */
export function setResultConfirmationPort(next: ResultConfirmationPort): void {
  port = next;
}
