/**
 * Main-plane authentication client → Kong → identity-service.
 * Admin Panel APIs / Admin IdP must never be called from this module (D-054/D-055).
 */

export type AuthIntegrationErrorCode =
  | "AUTH_SERVICE_UNAVAILABLE"
  | "VALIDATION"
  | "DUPLICATE_IDENTIFIER"
  | "INVALID_CREDENTIALS";

export class AuthIntegrationError extends Error {
  readonly code: AuthIntegrationErrorCode;
  readonly fieldErrors?: Record<string, string>;

  constructor(
    code: AuthIntegrationErrorCode,
    message: string,
    fieldErrors?: Record<string, string>,
  ) {
    super(message);
    this.name = "AuthIntegrationError";
    this.code = code;
    this.fieldErrors = fieldErrors;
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

function apiBase(): string {
  return (
    process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, "") ||
    "http://localhost:8000"
  );
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${apiBase()}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      credentials: "include",
      body: JSON.stringify(body),
    });
  } catch {
    throw new AuthIntegrationError(
      "AUTH_SERVICE_UNAVAILABLE",
      "Authentication API is unreachable.",
    );
  }

  const payload = (await response.json().catch(() => ({}))) as {
    code?: string;
    message?: string;
    fieldErrors?: Record<string, string>;
  };

  if (!response.ok) {
    if (response.status === 409 || payload.code === "DUPLICATE_IDENTIFIER") {
      throw new AuthIntegrationError(
        "DUPLICATE_IDENTIFIER",
        payload.message || "Duplicate identifier",
        payload.fieldErrors,
      );
    }
    if (response.status === 401) {
      throw new AuthIntegrationError(
        "INVALID_CREDENTIALS",
        payload.message || "Invalid credentials",
        payload.fieldErrors,
      );
    }
    if (response.status >= 500) {
      throw new AuthIntegrationError(
        "AUTH_SERVICE_UNAVAILABLE",
        payload.message || "Authentication service error",
      );
    }
    throw new AuthIntegrationError(
      "VALIDATION",
      payload.message || "Request failed",
      payload.fieldErrors,
    );
  }

  return payload as T;
}

export async function startRegistration(
  draft: RegistrationDraft,
): Promise<{ registrationRequestId: string }> {
  return postJson("/api/v1/auth/register/start", draft);
}

export async function verifyRegistrationEmailOtp(input: {
  registrationRequestId: string;
  code: string;
}): Promise<{ emailVerified: true }> {
  return postJson("/api/v1/auth/register/verify-email-otp", input);
}

export async function completeRegistrationPassword(input: {
  registrationRequestId: string;
  password: string;
}): Promise<{
  sessionEstablished: true;
  userAccountId?: string;
  sessionId?: string | null;
  tokens?: {
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
    refreshExpiresIn: number;
    tokenType: string;
  } | null;
}> {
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
}): Promise<{
  sessionEstablished: true;
  userAccountId?: string;
  sessionId?: string | null;
  tokens?: {
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
    refreshExpiresIn: number;
    tokenType: string;
  } | null;
}> {
  return postJson("/api/v1/auth/login/complete", input);
}

export async function resendAuthOtp(input: {
  challengeId: string;
}): Promise<{ accepted: true }> {
  return postJson("/api/v1/auth/challenge/resend", input);
}

export async function requestPasswordReset(input: {
  email: string;
}): Promise<{ accepted: true }> {
  return postJson("/api/v1/auth/recovery/password", input);
}

export async function requestUsernameRecovery(input: {
  verifiedMobile: string;
}): Promise<{ accepted: true }> {
  return postJson("/api/v1/auth/recovery/username", input);
}

export function isAuthIntegrationError(
  error: unknown,
): error is AuthIntegrationError {
  return error instanceof AuthIntegrationError;
}
