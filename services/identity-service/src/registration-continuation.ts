import { timingSafeEqual } from "crypto";
import { UnauthorizedException } from "@nestjs/common";
import { v4 as uuidv4 } from "uuid";
import { generateResetToken, hashToken } from "./crypto";
import { query } from "./db";

const PURPOSE_REGISTRATION_EMAIL = "registration_email_otp";
const REGISTRATION_LOGIN_PATH = "/auth/login";

/**
 * How long the password step may be resumed after email verification.
 * Same length as the approved idle limit (D-126). This is not an application session.
 */
export const REGISTRATION_CONTINUATION_TTL_MS = 30 * 60 * 1000;

export const REGISTRATION_CONTINUATION_COOKIE = "hamsu_reg_cont";

const REQUEST_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type RegistrationContinuationStep =
  | "start"
  | "email_otp"
  | "password"
  | "continuation_required"
  | "account_ready"
  | "unavailable";

export type RegistrationContinuationView = {
  step: RegistrationContinuationStep;
  registrationRequestId?: string;
  loginPath?: string;
};

export function continuationMaxAgeSeconds(): number {
  return REGISTRATION_CONTINUATION_TTL_MS / 1000;
}

/** Nginx sets this only on the HTTPS main server, overwriting any client value. */
export function isSecureRegistrationTransport(header: string | string[] | undefined): boolean {
  const value = Array.isArray(header) ? header[0] : header;
  return value === "1";
}

export function serializeContinuationCookie(token: string): string {
  return [
    `${REGISTRATION_CONTINUATION_COOKIE}=${encodeURIComponent(token)}`,
    "HttpOnly",
    "Secure",
    "SameSite=Lax",
    "Path=/api/v1",
    `Max-Age=${continuationMaxAgeSeconds()}`,
  ].join("; ");
}

export function readContinuationCookie(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator <= 0) continue;
    const name = part.slice(0, separator).trim();
    if (name !== REGISTRATION_CONTINUATION_COOKIE) continue;
    const raw = part.slice(separator + 1).trim();
    if (!raw) return null;
    try {
      return decodeURIComponent(raw);
    } catch {
      return null;
    }
  }
  return null;
}

function hashesEqual(stored: string, presented: string): boolean {
  const left = Buffer.from(stored);
  const right = Buffer.from(presented);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function continuationRequired(): never {
  throw new UnauthorizedException({
    code: "CONTINUATION_REQUIRED",
    message: "Registration continuation is required",
  });
}

/**
 * Issues a new password-step token for a request whose email OTP was just verified.
 * Returns the raw token once. Callers must put it only in an HttpOnly cookie.
 */
export async function issueRegistrationContinuation(registrationRequestId: string): Promise<string> {
  const token = generateResetToken();
  const now = new Date();
  const expires = new Date(now.getTime() + REGISTRATION_CONTINUATION_TTL_MS);
  await query(
    `INSERT INTO registration_password_continuation (
       continuation_id, registration_request_id, token_hash, expires_at, created_at, revoked_at
     ) VALUES ($1,$2,$3,$4,$5,NULL)
     ON CONFLICT (registration_request_id) DO UPDATE
       SET token_hash = EXCLUDED.token_hash,
           expires_at = EXCLUDED.expires_at,
           created_at = EXCLUDED.created_at,
           revoked_at = NULL`,
    [uuidv4(), registrationRequestId, hashToken(token), expires.toISOString(), now.toISOString()],
  );
  return token;
}

export async function revokeRegistrationContinuation(registrationRequestId: string): Promise<void> {
  await query(
    `UPDATE registration_password_continuation
     SET revoked_at = NOW()
     WHERE registration_request_id = $1 AND revoked_at IS NULL`,
    [registrationRequestId],
  );
}

/** Password creation requires this token. The registration request id is not sufficient. */
export async function assertActiveContinuation(
  registrationRequestId: string,
  token: string | null,
): Promise<void> {
  if (!token) continuationRequired();
  const presented = hashToken(token);
  const { rows } = await query<{
    token_hash: string;
    expires_at: Date;
    revoked_at: Date | null;
  }>(
    `SELECT token_hash, expires_at, revoked_at
     FROM registration_password_continuation
     WHERE registration_request_id = $1`,
    [registrationRequestId],
  );
  const row = rows[0];
  if (!row || row.revoked_at || !hashesEqual(row.token_hash, presented)) {
    continuationRequired();
  }
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    throw new UnauthorizedException({
      code: "CONTINUATION_EXPIRED",
      message: "Registration continuation expired",
    });
  }
}

type ContinuationRow = {
  registration_request_id: string;
  token_hash: string;
  expires_at: Date;
  revoked_at: Date | null;
  email_verified_at: Date | null;
  completed_user_account_id: string | null;
};

/**
 * Resolves the wizard step. A cookie token can open password creation.
 * A request id alone can only describe a safe next message.
 */
export async function resolveRegistrationContinuation(input: {
  token: string | null;
  requestId: string | null;
}): Promise<RegistrationContinuationView> {
  const requestId =
    input.requestId && REQUEST_ID_RE.test(input.requestId) ? input.requestId : null;

  if (input.token) {
    const presented = hashToken(input.token);
    const { rows } = await query<ContinuationRow>(
      `SELECT c.registration_request_id, c.token_hash, c.expires_at, c.revoked_at,
              r.email_verified_at, r.completed_user_account_id
       FROM registration_password_continuation c
       JOIN registration_request r ON r.registration_request_id = c.registration_request_id
       WHERE c.token_hash = $1`,
      [presented],
    );
    const row = rows[0];
    // A person who began again still has the cookie of the earlier request until the new code is verified. It opens
    // nothing here: the newer request is described by its id alone, as without a cookie.
    if (!row || !requestId || requestId === row.registration_request_id) {
      if (!row || row.revoked_at || !hashesEqual(row.token_hash, presented)) {
        return { step: "unavailable" };
      }
      if (new Date(row.expires_at).getTime() <= Date.now()) {
        return { step: "unavailable" };
      }
      if (row.completed_user_account_id) {
        return { step: "account_ready", loginPath: REGISTRATION_LOGIN_PATH };
      }
      if (!row.email_verified_at) return { step: "unavailable" };
      return { step: "password", registrationRequestId: row.registration_request_id };
    }
  }

  if (!input.requestId) return { step: "start" };
  if (!requestId) return { step: "unavailable" };

  const { rows } = await query<{
    email_verified_at: Date | null;
    completed_user_account_id: string | null;
  }>(
    `SELECT email_verified_at, completed_user_account_id
     FROM registration_request WHERE registration_request_id = $1`,
    [requestId],
  );
  const req = rows[0];
  if (!req) return { step: "unavailable" };
  if (req.completed_user_account_id) {
    return { step: "account_ready", loginPath: REGISTRATION_LOGIN_PATH };
  }
  if (req.email_verified_at) return { step: "continuation_required" };

  const openChallenge = await query(
    `SELECT 1 FROM auth_challenge
     WHERE registration_request_id = $1
       AND purpose = $2
       AND consumed_at IS NULL
       AND expires_at > NOW()
     LIMIT 1`,
    [requestId, PURPOSE_REGISTRATION_EMAIL],
  );
  if ((openChallenge.rowCount ?? 0) > 0) {
    return { step: "email_otp", registrationRequestId: requestId };
  }
  return { step: "unavailable" };
}
