/**
 * Main-plane authentication client → Kong → identity-service.
 * Admin Panel APIs / Admin IdP must never be called from this module (D-054/D-055).
 */

import { resolveBrowserApiBase } from "@/lib/auth/api-base";
import { loadSession } from "@/lib/auth/session";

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
  | "SECURE_CHANNEL_REQUIRED";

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
  companyRegistrationInfo?: string;
  ceoFullName?: string;
  ceoIdentityInfo?: string;
  termsAccepted: boolean;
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
  mobile: {
    recorded: boolean;
    e164Masked: string | null;
    ownershipMatchStatus: string;
    accessVerified: boolean;
    manuallyVerified: boolean;
    smsDeliverySupported: boolean | null;
    usableForRecovery: boolean;
  };
  verificationCases: Array<{ caseKind: string; status: string }>;
  nextSteps: string[];
  providerNotes: {
    finnotechOwnershipMatch: string;
    outboundSms: string;
    visualKyc: string;
  };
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

export async function logoutBrowserSession(csrfToken: string): Promise<void> {
  await fetch(`${apiBase()}/api/v1/auth/logout`, {
    method: "POST",
    credentials: "include",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-Hamsu-CSRF": csrfToken,
    },
    body: "{}",
  });
}

export async function fetchSessionMe(): Promise<SessionMeResponse> {
  const session = loadSession();
  if (!session?.sessionId) {
    throw new AuthIntegrationError("UNAUTHORIZED", "No session");
  }
  return getJson("/api/v1/auth/session/me", { "X-Session-Id": session.sessionId });
}

export async function startMobileOwnershipMatch(): Promise<never> {
  const session = loadSession();
  if (!session?.sessionId) {
    throw new AuthIntegrationError("UNAUTHORIZED", "No session");
  }
  return postJson("/api/v1/auth/verification/mobile-ownership/start", {}, {
    headers: { "X-Session-Id": session.sessionId },
  });
}

export function isAuthIntegrationError(
  error: unknown,
): error is AuthIntegrationError {
  return error instanceof AuthIntegrationError;
}
