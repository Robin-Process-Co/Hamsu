/**
 * Main-plane authentication client → Kong → identity-service.
 * Admin Panel APIs / Admin IdP must never be called from this module (D-054/D-055).
 */

import { resolveBrowserApiBase } from "@/lib/auth/api-base";
import type { LegalDocument, LegalDocuments, LegalKind } from "@/lib/legal/documents";

export type AuthIntegrationErrorCode =
  | "AUTH_SERVICE_UNAVAILABLE"
  | "VALIDATION"
  | "DUPLICATE_IDENTIFIER"
  | "INVALID_CREDENTIALS"
  | "UNAUTHORIZED"
  | "CHALLENGE_RESTRICTED"
  | "RATE_LIMITED"
  | "PROVIDER_NOT_CONFIGURED"
  | "PROVIDER_ENABLEMENT_PENDING"
  | "OWNERSHIP_MATCH_UNAVAILABLE"
  | "MOBILE_NOT_RECORDED"
  | "EMAIL_DELIVERY_FAILED"
  | "CONTINUATION_REQUIRED"
  | "CONTINUATION_EXPIRED"
  | "SECURE_CHANNEL_REQUIRED"
  | "LEGAL_TEXT_CHANGED"
  | "LEGAL_TEXT_NOT_PUBLISHED"
  | "REGISTRATION_TEST_ONLY";

export class AuthIntegrationError extends Error {
  readonly code: AuthIntegrationErrorCode;
  readonly fieldErrors?: Record<string, string>;
  readonly recovery?: {
    passwordRecoveryPath: string;
    usernameRecoveryPath: string;
    messageKey: string;
  };
  readonly field?: string;

  constructor(
    code: AuthIntegrationErrorCode,
    message: string,
    extras?: {
      fieldErrors?: Record<string, string>;
      recovery?: AuthIntegrationError["recovery"];
      field?: string;
    },
  ) {
    super(message);
    this.name = "AuthIntegrationError";
    this.code = code;
    this.fieldErrors = extras?.fieldErrors;
    this.recovery = extras?.recovery;
    this.field = extras?.field;
  }
}

export type AccountCategory = "individual" | "legal_entity";
export type IndividualOrigin = "iranian" | "non_iranian";

export type RegistrationDraft = {
  category: AccountCategory;
  individualOrigin?: IndividualOrigin;
  firstName?: string;
  lastName?: string;
  nationalId?: string;
  mobile?: string;
  email: string;
  nationality?: string;
  legalName?: string;
  countryOfIncorporation?: string;
  companyType?: string;
  companyTypeOther?: string;
  registrationNumber?: string;
  registrationDate?: string;
  ceoFirstName?: string;
  ceoLastName?: string;
  ceoNationality?: string;
  termsAccepted: boolean;
  /** The versions that were on the page when the box was ticked, once both texts are published. The server compares them. */
  termsVersion?: string;
  privacyVersion?: string;
  /** The language in which both were shown. */
  legalLanguage?: "fa" | "en";
  /** The versions are those of the test texts (D-362). Both sets count from 1, so the numbers alone do not say which was read. */
  testTexts?: true;
};

export type LoginCredentials = {
  email: string;
  password: string;
};

export type SessionBundle = {
  sessionEstablished: boolean;
  accountReady?: boolean;
  loginPath?: string;
  userAccountId?: string;
  sessionId?: string | null;
  tokens?: {
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
    refreshExpiresIn: number;
    tokenType: string;
  } | null;
};

function apiBase(): string {
  const pageHostname = typeof window !== "undefined" ? window.location.hostname : "";
  return resolveBrowserApiBase({
    configuredBase: process.env.NEXT_PUBLIC_API_BASE_URL,
    pageHostname,
  });
}

function unwrapErrorBody(payload: Record<string, unknown>): {
  code?: string;
  message?: string;
  fieldErrors?: Record<string, string>;
  recovery?: AuthIntegrationError["recovery"];
  field?: string;
} {
  const nested = payload.message;
  if (Array.isArray(nested)) {
    const text = nested.filter((item): item is string => typeof item === "string").join(" ");
    return {
      code: typeof payload.code === "string" ? payload.code : undefined,
      message: text || undefined,
      fieldErrors: payload.fieldErrors as Record<string, string> | undefined,
    };
  }
  if (nested && typeof nested === "object") {
    const n = nested as Record<string, unknown>;
    return {
      code: typeof n.code === "string" ? n.code : typeof payload.code === "string" ? payload.code : undefined,
      message: typeof n.message === "string" ? n.message : undefined,
      fieldErrors: n.fieldErrors as Record<string, string> | undefined,
      recovery: n.recovery as AuthIntegrationError["recovery"] | undefined,
      field: typeof n.field === "string" ? n.field : undefined,
    };
  }
  return {
    code: typeof payload.code === "string" ? payload.code : undefined,
    message: typeof payload.message === "string" ? payload.message : undefined,
    fieldErrors: payload.fieldErrors as Record<string, string> | undefined,
    recovery: payload.recovery as AuthIntegrationError["recovery"] | undefined,
    field: typeof payload.field === "string" ? payload.field : undefined,
  };
}

async function postJson<T>(path: string, body: unknown, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${apiBase()}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(init?.headers || {}),
      },
      credentials: "include",
      body: JSON.stringify(body),
      ...init,
    });
  } catch {
    throw new AuthIntegrationError(
      "AUTH_SERVICE_UNAVAILABLE",
      "Authentication API is unreachable.",
    );
  }

  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  const err = unwrapErrorBody(payload);

  if (!response.ok) {
    if (err.code === "LEGAL_TEXT_CHANGED" || err.code === "LEGAL_TEXT_NOT_PUBLISHED") {
      throw new AuthIntegrationError(err.code, err.message || "The legal texts have changed or are not published");
    }
    if (err.code === "REGISTRATION_TEST_ONLY") {
      throw new AuthIntegrationError(err.code, err.message || "Only the mailboxes of the test can register here");
    }
    if (response.status === 409 || err.code === "DUPLICATE_IDENTIFIER") {
      throw new AuthIntegrationError(
        "DUPLICATE_IDENTIFIER",
        err.message || "Duplicate identifier",
        { fieldErrors: err.fieldErrors, recovery: err.recovery, field: err.field },
      );
    }
    if (err.code === "CONTINUATION_REQUIRED" || err.code === "CONTINUATION_EXPIRED") {
      throw new AuthIntegrationError(
        err.code,
        err.message || "Registration continuation is not authorized",
        { fieldErrors: err.fieldErrors },
      );
    }
    if (err.code === "SECURE_CHANNEL_REQUIRED") {
      throw new AuthIntegrationError(
        "SECURE_CHANNEL_REQUIRED",
        err.message || "Password submission requires a secure connection",
      );
    }
    if (response.status === 401) {
      throw new AuthIntegrationError(
        "INVALID_CREDENTIALS",
        err.message || "Invalid credentials",
        { fieldErrors: err.fieldErrors },
      );
    }
    if (err.code === "CHALLENGE_RESTRICTED" || response.status === 429) {
      throw new AuthIntegrationError(
        err.code === "RATE_LIMITED" ? "RATE_LIMITED" : "CHALLENGE_RESTRICTED",
        err.message || "Verification temporarily restricted",
        { fieldErrors: err.fieldErrors },
      );
    }
    if (err.code === "RATE_LIMITED") {
      throw new AuthIntegrationError(
        "RATE_LIMITED",
        err.message || "Too many verification requests",
        { fieldErrors: err.fieldErrors },
      );
    }
    if (err.code === "EMAIL_DELIVERY_FAILED") {
      throw new AuthIntegrationError(
        "EMAIL_DELIVERY_FAILED",
        err.message || "The verification email could not be sent.",
      );
    }
    if (
      err.code === "PROVIDER_NOT_CONFIGURED" ||
      err.code === "PROVIDER_ENABLEMENT_PENDING" ||
      err.code === "OWNERSHIP_MATCH_UNAVAILABLE" ||
      err.code === "MOBILE_NOT_RECORDED"
    ) {
      throw new AuthIntegrationError(
        err.code,
        err.message || "Verification provider step unavailable",
      );
    }
    if (response.status >= 500) {
      throw new AuthIntegrationError(
        "AUTH_SERVICE_UNAVAILABLE",
        err.message || "Authentication service error",
      );
    }
    throw new AuthIntegrationError("VALIDATION", err.message || "Request failed", {
      fieldErrors: err.fieldErrors,
    });
  }

  return payload as T;
}

async function getJson<T>(path: string, headers?: Record<string, string>): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${apiBase()}${path}`, {
      method: "GET",
      headers: {
        Accept: "application/json",
        ...(headers || {}),
      },
      credentials: "include",
    });
  } catch {
    throw new AuthIntegrationError(
      "AUTH_SERVICE_UNAVAILABLE",
      "Authentication API is unreachable.",
    );
  }
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new AuthIntegrationError(
      response.status === 401 ? "UNAUTHORIZED" : "AUTH_SERVICE_UNAVAILABLE",
      "Session request failed",
    );
  }
  return payload as T;
}

/** Public. A `document` of null: no text of this kind is published. `testRegistrationOnly`: a test environment, closed to everybody else. */
export async function readLegalText(kind: LegalKind, version?: string): Promise<{ document: LegalDocument | null; testRegistrationOnly: boolean }> {
  const earlier = version ? `&version=${encodeURIComponent(version)}` : "";
  const answer = await getJson<{ version?: LegalDocument | null; testRegistrationOnly?: boolean }>(`/api/v1/auth/legal-text?kind=${kind}${earlier}`);
  if (answer.version === undefined) throw new AuthIntegrationError("AUTH_SERVICE_UNAVAILABLE", "The legal text could not be read");
  return { document: answer.version, testRegistrationOnly: answer.testRegistrationOnly === true };
}

/** Public. `null`: no text of this kind is published. */
export async function fetchLegalText(kind: LegalKind, version?: string): Promise<LegalDocument | null> {
  return (await readLegalText(kind, version)).document;
}

/**
 * The two test texts of a test mailbox, where only those register (D-362). They are no published texts and are answered to
 * nobody else. The address goes in the body, so that no address of a person stands in a URL.
 */
export async function readTestTexts(email: string): Promise<LegalDocuments> {
  const answer = await postJson<{ test?: unknown; terms?: LegalDocument; privacy?: LegalDocument }>("/api/v1/auth/register/texts", { email });
  if (answer.test !== true || !answer.terms?.version || !answer.privacy?.version) {
    throw new AuthIntegrationError("AUTH_SERVICE_UNAVAILABLE", "The test texts could not be read");
  }
  return { terms: answer.terms, privacy: answer.privacy };
}

export async function startRegistration(
  draft: RegistrationDraft,
): Promise<{ registrationRequestId: string; challengeId: string }> {
  return postJson("/api/v1/auth/register/start", draft);
}

export async function verifyRegistrationEmailOtp(input: {
  registrationRequestId: string;
  code: string;
}): Promise<{ emailVerified: true; continuationIssued: boolean }> {
  return postJson("/api/v1/auth/register/verify-email-otp", input);
}

export type RegistrationContinuationStep =
  | "start"
  | "email_otp"
  | "password"
  | "continuation_required"
  | "account_ready"
  | "unavailable";

export type RegistrationContinuation = {
  step: RegistrationContinuationStep;
  registrationRequestId?: string;
  loginPath?: string;
};

/** Server-authorized step. The request id only selects a safe message; it does not authorize a password. */
export async function readRegistrationContinuation(
  requestId?: string,
): Promise<RegistrationContinuation> {
  const params = requestId ? `?request=${encodeURIComponent(requestId)}` : "";
  let response: Response;
  try {
    response = await fetch(`${apiBase()}/api/v1/auth/register/continuation${params}`, {
      method: "GET",
      headers: { Accept: "application/json" },
      credentials: "include",
    });
  } catch {
    throw new AuthIntegrationError(
      "AUTH_SERVICE_UNAVAILABLE",
      "Authentication API is unreachable.",
    );
  }
  const payload = (await response.json().catch(() => ({}))) as RegistrationContinuation;
  if (!response.ok || !payload.step) {
    throw new AuthIntegrationError("AUTH_SERVICE_UNAVAILABLE", "Registration continuation is unavailable");
  }
  return payload;
}

export async function completeRegistrationPassword(input: {
  registrationRequestId: string;
  password: string;
}): Promise<SessionBundle> {
  return postJson("/api/v1/auth/register/set-password", input);
}

export async function startLogin(
  credentials: LoginCredentials,
): Promise<{ challengeId: string; method: "email" | "sms" | "totp" }> {
  return postJson("/api/v1/auth/login/start", credentials);
}

export async function completeLoginOtp(input: {
  challengeId: string;
  code: string;
}): Promise<SessionBundle> {
  return postJson("/api/v1/auth/login/complete", input);
}

export async function resendAuthOtp(input: {
  challengeId: string;
}): Promise<{ accepted: true; challengeId: string }> {
  return postJson("/api/v1/auth/challenge/resend", input);
}

export async function requestPasswordReset(input: {
  email: string;
}): Promise<{ accepted: true }> {
  return postJson("/api/v1/auth/recovery/password", input);
}

export async function completePasswordReset(input: {
  token: string;
  password: string;
}): Promise<{ passwordUpdated: true }> {
  return postJson("/api/v1/auth/recovery/password/complete", input);
}

export async function requestUsernameRecovery(input: {
  verifiedMobile: string;
}): Promise<{ accepted: true; smsDeferred?: true; supportPath?: string }> {
  return postJson("/api/v1/auth/recovery/username", input);
}

export type ForeignCompanyFile = "registration" | "ceo-passport" | "signing-authority";
/** `scanning`: it arrived and has no verdict yet. A lost file counts as missing. */
export type EvidenceFileState = "missing" | "scanning" | "clean" | "infected";
export type ForeignCompanyView = {
  ceoStepAvailable: boolean;
  submitted: boolean;
  uploadsOpen: boolean;
  files: Record<ForeignCompanyFile, EvidenceFileState>;
};

export type SessionMeResponse = {
  userAccountId: string;
  email: string;
  accountCategory: string;
  registrationLifecycle: string;
  emailVerified: boolean;
  passwordSet: boolean;
  limitedDashboard: true;
  verificationRequired: true;
  participationBlocked: true;
  /**
   * A test account of Test/Stage (D-362). `current` ends with its entry and with the switch of the server; `testVerifiedAt`
   * stays. Null or absent for every other account. It never replaces the real status.
   */
  syntheticTest?: { current: boolean; endsAt: string; testVerifiedAt: string | null } | null;
  mobile: {
    recorded: boolean;
    e164Masked: string | null;
    ownershipMatchStatus: string;
    accessVerified: boolean;
    manuallyVerified: boolean;
    smsDeliverySupported: boolean | null;
    usableForRecovery: boolean;
  };
  verificationCases: Array<{
    caseKind: string;
    status: string;
    correctionReason: string | null;
    updatedAt: string;
  }>;
  visualKyc: "not_submitted" | "submitted" | "temporarily_unavailable";
  passportRecorded: boolean;
  /** Whether identity files can be received now. */
  uploadsOpen?: boolean;
  /** The image of the current passport. Null or absent for everyone but a non-Iranian individual. */
  passportImage?: EvidenceFileState | null;
  nextSteps: string[];
  /** Server-side service readiness only. Never an approval or eligibility signal. */
  providers: { shahkar: boolean; smsOtp: boolean; visualKyc: boolean; corporateKyb: boolean };
  /** True when the company national ID and CEO national code were entered (values never returned). */
  companyIdentifiersRecorded: boolean;
  /** Company accounts: the board listing and the CEO's own identity evidence. Null for a person. */
  representative?: { boardListingFinished: boolean; identityEvidenceRecorded: boolean } | null;
  /** Only for a company registered outside Iran. Null or absent for everyone else. */
  foreignCompany?: ForeignCompanyView | null;
};

export type BrowserSession = {
  userAccountId: string;
  registrationLifecycle: string;
  email: string;
  csrfToken: string;
  absoluteExpiresAt: string;
};

export async function fetchBrowserSession(): Promise<BrowserSession> {
  let response: Response;
  try {
    response = await fetch(`${apiBase()}/api/v1/auth/session?activity=1`, {
      headers: { Accept: "application/json", "X-Hamsu-Activity": "1" },
      credentials: "include",
    });
  } catch {
    throw new AuthIntegrationError("AUTH_SERVICE_UNAVAILABLE", "Authentication API is unreachable.");
  }
  if (response.status === 401) {
    throw new AuthIntegrationError("UNAUTHORIZED", "Session request failed");
  }
  if (!response.ok) {
    throw new AuthIntegrationError("AUTH_SERVICE_UNAVAILABLE", "Session request failed");
  }
  return (await response.json()) as BrowserSession;
}

/** One live session of the signed-in account (§14.1). The handle is not a cookie or token. */
export type AccountSession = {
  handle: string;
  current: boolean;
  createdAt: string;
  lastActivityAt: string;
  idleExpiresAt: string;
  absoluteExpiresAt: string;
};

/** Reading the list is not user activity, so it sends no activity header. */
export async function fetchAccountSessions(): Promise<AccountSession[]> {
  let response: Response;
  try {
    response = await fetch(`${apiBase()}/api/v1/auth/sessions`, {
      headers: { Accept: "application/json" },
      credentials: "include",
    });
  } catch {
    throw new AuthIntegrationError("AUTH_SERVICE_UNAVAILABLE", "Session list is unreachable.");
  }
  if (response.status === 401) throw new AuthIntegrationError("UNAUTHORIZED", "Session required");
  if (!response.ok) throw new AuthIntegrationError("AUTH_SERVICE_UNAVAILABLE", "Session list failed");
  const body = (await response.json()) as { sessions?: AccountSession[] };
  return Array.isArray(body.sessions) ? body.sessions : [];
}

async function postSessionCommand(path: string, csrfToken: string): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${apiBase()}${path}`, {
      method: "POST",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-Hamsu-CSRF": csrfToken,
      },
      body: "{}",
    });
  } catch {
    throw new AuthIntegrationError("AUTH_SERVICE_UNAVAILABLE", "Session request failed");
  }
  if (response.status === 401) throw new AuthIntegrationError("UNAUTHORIZED", "Session required");
  if (!response.ok) throw new AuthIntegrationError("AUTH_SERVICE_UNAVAILABLE", "Session request was not accepted");
  return response.json();
}

/** Ends one other session. The current session ends only through sign-out. */
export async function revokeAccountSession(handle: string, csrfToken: string): Promise<void> {
  await postSessionCommand(`/api/v1/auth/sessions/${encodeURIComponent(handle)}/revoke`, csrfToken);
}

/** Ends every other session; this one stays signed in. Returns how many ended. */
export async function revokeOtherAccountSessions(csrfToken: string): Promise<number> {
  const body = (await postSessionCommand("/api/v1/auth/sessions/revoke-others", csrfToken)) as { revoked?: number };
  return typeof body.revoked === "number" ? body.revoked : 0;
}

/**
 * Revokes the application session and confirms it with a fresh session read.
 * Resolves only when the server no longer accepts the session; any other outcome
 * throws, so the caller never shows a signed-out state that the server did not reach.
 */
export async function logoutBrowserSession(csrfToken: string): Promise<void> {
  let response: Response;
  try {
    response = await fetch(`${apiBase()}/api/v1/auth/logout`, {
      method: "POST",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-Hamsu-CSRF": csrfToken,
      },
      body: "{}",
    });
  } catch {
    throw new AuthIntegrationError("AUTH_SERVICE_UNAVAILABLE", "Logout request failed");
  }
  if (!response.ok) {
    throw new AuthIntegrationError("AUTH_SERVICE_UNAVAILABLE", "Logout was not accepted");
  }
  try {
    await fetchBrowserSession();
  } catch (err) {
    if (isAuthIntegrationError(err) && err.code === "UNAUTHORIZED") return;
    throw err;
  }
  throw new AuthIntegrationError("AUTH_SERVICE_UNAVAILABLE", "Session still active after logout");
}

export async function fetchSessionMe(): Promise<SessionMeResponse> {
  return getJson("/api/v1/auth/session/me");
}

/** Verification step failure with the server's code. The client never infers success. */
export class VerificationRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly field?: string,
  ) {
    super(message);
  }
}

/**
 * `tooLarge`: the code for a body that the edge refused before the service saw it. `charged`: the service asks a provider
 * and the answer takes long, so whatever did not come from the service itself leaves the result open.
 */
async function verificationPost<T>(path: string, body: BodyInit | null, json: boolean, tooLarge = "VIDEO_TOO_LARGE", charged = false): Promise<T> {
  let session: BrowserSession;
  try {
    session = await fetchBrowserSession();
  } catch (err) {
    if (isAuthIntegrationError(err) && err.code === "UNAUTHORIZED") {
      throw new VerificationRequestError(401, "UNAUTHORIZED", "Session expired");
    }
    throw new VerificationRequestError(0, "SERVICE_UNAVAILABLE", "Service unavailable");
  }
  let response: Response;
  try {
    response = await fetch(`${apiBase()}${path}`, {
      method: "POST",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "X-Hamsu-CSRF": session.csrfToken,
        ...(json ? { "Content-Type": "application/json" } : {}),
      },
      body,
    });
  } catch {
    // The request may have arrived: a lost answer says nothing about what the server did.
    throw new VerificationRequestError(0, "OUTCOME_UNKNOWN", "No answer received");
  }
  const read: unknown = await response.json().catch(() => null);
  const payload = (read ?? {}) as Record<string, unknown>;
  if (response.ok && charged && read === null) throw new VerificationRequestError(response.status, "OUTCOME_UNKNOWN", "Unreadable answer");
  if (!response.ok) {
    const err = unwrapErrorBody(payload);
    const unclear = response.status >= 500 || (charged && response.status !== 401);
    throw new VerificationRequestError(
      response.status,
      // A server error without a code comes from the gateway or the CDN; the service may still finish.
      err.code || (response.status === 413 ? tooLarge : unclear ? "OUTCOME_UNKNOWN" : "REQUEST_FAILED"),
      err.message || "Request failed",
      err.field,
    );
  }
  return payload as T;
}

const V = "/api/v1/auth/verification";

const EXTENSIONS: Record<string, string> = {
  "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "video/mp4": "mp4", "video/webm": "webm",
};
/**
 * The name a file is sent under. The person's own file name may say who they are, so it stays here; the server refuses a
 * file whose name does not end like its type. A type that is not listed gets no ending and is refused there.
 */
function sentName(name: string, file: Blob): string {
  const extension = EXTENSIONS[file.type.split(";")[0].trim().toLowerCase()];
  return extension ? `${name}.${extension}` : name;
}

/** `mobile` only for a company account, whose representative gives their own number here. */
export function startMobileOwnershipMatch(mobile?: string): Promise<{ ownershipMatchStatus: string; alreadyMatched: boolean }> {
  return verificationPost(`${V}/mobile-ownership/start`, JSON.stringify({ mobile }), true);
}

export function startMobilePossession(): Promise<
  | { alreadyVerified: true }
  | { alreadyVerified: false; sendOutcome: "accepted" | "unknown"; challengeId: string; expiresAt: string; resendAvailableAt: string }
> {
  return verificationPost(`${V}/mobile-possession/start`, "{}", true);
}

export function completeMobilePossession(challengeId: string, code: string): Promise<{ accessVerified: true }> {
  return verificationPost(`${V}/mobile-possession/complete`, JSON.stringify({ challengeId, code }), true);
}

export function submitVisualKyc(input: {
  video: Blob;
  birthDate: string;
  serialNumber: string;
}): Promise<{ caseStatus: "under_review" | "in_progress" | "approved" }> {
  const form = new FormData();
  form.append("birthDate", input.birthDate);
  form.append("serialNumber", input.serialNumber);
  form.append("video", input.video, sentName("video", input.video));
  return verificationPost(`${V}/iranian/visual-kyc`, form, false, "VIDEO_TOO_LARGE", true);
}

export type PassportSubmission = {
  countryOfIssuance: string;
  passportNumber: string;
  /** As printed in the passport. */
  legalName: string;
  nationalities: string[];
  /** ISO dates. */
  birthDate: string;
  expiresOn: string;
};

export function submitPassport(input: PassportSubmission): Promise<{
  identityStatus: string;
  mobileStatus: string | null;
}> {
  return verificationPost(`${V}/non-iranian/passport`, JSON.stringify(input), true);
}

/** After the passport details, and again only when the scanner refused the image before. */
export function submitPassportImage(file: File): Promise<{ scanStatus: "pending" }> {
  const form = new FormData();
  form.append("image", file, sentName("document", file));
  return verificationPost(`${V}/non-iranian/passport/image`, form, false, "DOCUMENT_TOO_LARGE");
}

/** Corporate verification: provider-backed lookups for human review (D-140 §4). */
export function submitCompanyVerification(input: { companyNationalId: string; ceoNationalCode: string }): Promise<{
  companyKybStatus: string;
  ceoStatus: string;
  authorityStatus: string;
  temporarilyUnavailable: boolean;
  /** Checks that did not run because their service is not available. The other cases went on. */
  servicesNotAvailable?: Array<"companyInfo" | "boardMembers" | "authorizedSignatories">;
}> {
  return verificationPost(`${V}/company/submit`, JSON.stringify(input), true);
}

/** A company registered outside Iran. What is left out stays as it was submitted before. */
export type ForeignCompanySubmission = {
  registeredName?: string;
  registrationNumber?: string;
  registrationAuthority?: string;
  ceoPassport?: PassportSubmission;
};

export function submitForeignCompany(input: ForeignCompanySubmission): Promise<{ companyKybStatus: string; ceoStatus: string; authorityStatus: string }> {
  return verificationPost(`${V}/company/foreign/submit`, JSON.stringify(input), true);
}

export function submitForeignCompanyFile(name: ForeignCompanyFile, file: File): Promise<{ scanStatus: "pending" }> {
  const form = new FormData();
  form.append("file", file, sentName("document", file));
  return verificationPost(`${V}/company/foreign/files/${name}`, form, false, "DOCUMENT_TOO_LARGE");
}

/** What a notice is about. Each kind has its own text, versions and acceptances (OD-119). */
export type ConsentKind = "identity_video" | "passport" | "company_documents";
export type IdentityConsent = {
  kind: ConsentKind;
  /** `null`: no text is published, and the step stays closed. */
  version: {
    id: string; number: number; textFa: string; textEn: string; checkboxFa: string; checkboxEn: string; privacyPolicy: { version: string };
  } | null;
  /** Of the current version only. */
  acceptedAt: string | null;
};

export function fetchIdentityConsent(kind: ConsentKind): Promise<IdentityConsent> {
  return getJson(`${V}/identity-consent?kind=${kind}`);
}

/** `versionId` and `language` name the text the person read. The server refuses any other version. */
export function acceptIdentityConsent(input: { kind: ConsentKind; versionId: string; language: "fa" | "en" }): Promise<{ acceptedAt: string }> {
  return verificationPost(`${V}/identity-consent`, JSON.stringify({ ...input, accepted: true }), true);
}

export type AcceptedConsent = { kind: ConsentKind; number: number; language: "fa" | "en"; acceptedAt: string; text: string; checkbox: string };

/** The consent texts of the identity steps that this account accepted, word for word. */
export async function fetchAcceptedConsents(): Promise<AcceptedConsent[]> {
  return (await getJson<{ accepted: AcceptedConsent[] }>(`${V}/identity-consent/accepted`)).accepted;
}

/** `test`: a text of the test environment (D-362). It has no legal effect and is never an acceptance of a published text. */
export type LegalAcceptance = {
  /** Empty while nothing is published. */
  due: { kind: LegalKind; version: string; test: boolean }[];
  accepted: { id: string; kind: LegalKind; version: string; test: boolean; language: "fa" | "en"; acceptedAt: string }[];
};

/** An entry that does not say whether it is a test text is never shown as a real one: the whole answer counts as unread. */
export async function fetchLegalAcceptance(): Promise<LegalAcceptance> {
  const answer = await getJson<LegalAcceptance>("/api/v1/auth/legal-acceptance");
  if (![...answer.due, ...answer.accepted].every((entry) => typeof entry.test === "boolean")) {
    throw new AuthIntegrationError("AUTH_SERVICE_UNAVAILABLE", "The acceptances could not be read");
  }
  return answer;
}

/** The words of a test text that this account has to accept or accepted. Nobody else can read them. */
export async function fetchOwnTestText(kind: LegalKind, version: string): Promise<LegalDocument | null> {
  const answer = await getJson<{ version?: LegalDocument; test?: unknown }>(`/api/v1/auth/legal-acceptance/text?kind=${kind}&version=${encodeURIComponent(version)}&test=true`);
  return answer.test === true && answer.version ? answer.version : null;
}

/** `version`, `test` and `language` name the text the person read. The server refuses any version but the one in force. */
export function acceptLegalText(input: { kind: LegalKind; version: string; language: "fa" | "en"; test?: true }): Promise<{ acceptedAt: string }> {
  return verificationPost("/api/v1/auth/legal-acceptance", JSON.stringify({ ...input, accepted: true }), true);
}

export const PRIVACY_REQUEST_TYPES = ["access", "copy", "correction", "account_closure", "deletion"] as const;
export type PrivacyRequestType = (typeof PRIVACY_REQUEST_TYPES)[number];

/** A request about the person's own data (D-350). Its status and answer come from the server only. */
export type PrivacyRequest = {
  id: string; reference: string; type: PrivacyRequestType; status: "received" | "in_review" | "answered" | "declined";
  createdAt: string; description: string; answer: string | null; answeredAt: string | null;
};

export async function fetchPrivacyRequests(): Promise<PrivacyRequest[]> {
  return (await getJson<{ requests: PrivacyRequest[] }>("/api/v1/auth/privacy-requests")).requests;
}

export function sendPrivacyRequest(input: { type: PrivacyRequestType; description: string }): Promise<{ reference: string }> {
  return verificationPost("/api/v1/auth/privacy-requests", JSON.stringify(input), true);
}

export type PersonCategory = "iranian_individual" | "non_iranian_individual";

export type CategoryRequest = {
  id: string; reference: string; status: "received" | "in_review" | "approved" | "declined";
  currentCategory: string; targetCategory: PersonCategory; createdAt: string; answer: string | null; answeredAt: string | null;
};

/** Which way is open for correcting the account type now (D-348), and to what. The server decides again at the change. */
export type CategoryCorrectionState = {
  category: string; path: "self" | "request" | "none"; reason: string | null; targets: PersonCategory[];
  openRequest: CategoryRequest | null; lastAnswered: CategoryRequest | null;
};

export type CategoryDetails = { firstName?: string; lastName?: string; nationalId?: string; mobile?: string; nationality?: string };

const CC = "/api/v1/auth/category-correction";

export function fetchCategoryCorrection(): Promise<CategoryCorrectionState> {
  return getJson(CC);
}

/** Sends a code to the e-mail address of the account. */
export function sendCategoryCode(): Promise<{ challengeId: string; resendAvailableAt: string }> {
  return verificationPost(`${CC}/code`, "{}", true);
}

export function correctCategory(input: CategoryDetails & { targetCategory: PersonCategory; challengeId: string; code: string }): Promise<{ category: string }> {
  return verificationPost(CC, JSON.stringify(input), true);
}

export function sendCategoryRequest(input: CategoryDetails & { targetCategory: PersonCategory; reason: string; evidence: string }): Promise<{ reference: string }> {
  return verificationPost(`${CC}/request`, JSON.stringify(input), true);
}

/** The standing platform-fee undertaking in force, if any, and when this account's party accepted it. */
export type UndertakingStatus = {
  undertaking: { versionId: string; versionNumber: number; effectiveAt: string; text: { fa: string; en: string } } | null;
  acceptedAt: string | null;
};

const U = "/api/v1/auth/undertakings/platform-fee";

export function fetchUndertaking(): Promise<UndertakingStatus> {
  return getJson(U);
}

/** `versionId` and `language` name the text the person read. The server refuses any other version. */
export function startUndertakingAcceptance(input: { versionId: string; language: "fa" | "en" }): Promise<
  | { alreadyAccepted: true; acceptedAt: string }
  | { alreadyAccepted: false; sendOutcome: "accepted" | "unknown"; requestId: string; expiresAt: string; resendAvailableAt: string }
> {
  return verificationPost(`${U}/acceptance/start`, JSON.stringify({ ...input, decision: "accept" }), true);
}

export function completeUndertakingAcceptance(requestId: string, code: string): Promise<{ acceptedAt: string }> {
  return verificationPost(`${U}/acceptance/complete`, JSON.stringify({ requestId, code }), true);
}

export function isAuthIntegrationError(
  error: unknown,
): error is AuthIntegrationError {
  return error instanceof AuthIntegrationError;
}
