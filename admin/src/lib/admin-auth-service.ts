import { randomUUID } from "crypto";
import { query, withAdminTransaction } from "./admin-db";
import { writeAdminAudit } from "./admin-audit";
import { authentikVerifyCurrentPassword, findAuthentikUserById } from "./authentik-admin-api";
import { openSealed, seal } from "./crypto-box";
import {
  clearIdpRequiredActions,
  decodeJwtPayload,
  deleteOtpCredentials,
  findUserByUsername,
  listSuperAdminUsers,
  logoutAllUserSessions,
  logoutRefreshToken,
  passwordGrant,
  putOtpCredential,
  resetUserPassword,
} from "./admin-idp";
import { rejectMainTokenOnAdmin } from "./token-guard";
import { generateTotpSecret, totpOtpauthUrl, verifyTotp } from "./totp";

export type SessionState = "setup_password" | "setup_totp" | "active";

export type AdminSession = {
  sessionId: string;
  keycloakUserId: string;
  username: string;
  state: SessionState;
  accessToken: string | null;
};

const COOKIE = "hamsu_admin_session";
const LOGIN_CHALLENGE_COOKIE = "hamsu_admin_login_challenge";
const SESSION_ABS_MS = 12 * 60 * 60 * 1000;
const SESSION_IDLE_MS = 30 * 60 * 1000;
const LOGIN_CHALLENGE_TTL_MS = 5 * 60 * 1000;

export function sessionCookieName(): string {
  return COOKIE;
}

export function loginChallengeCookieName(): string {
  return LOGIN_CHALLENGE_COOKIE;
}

export async function ensureSingletonRow(input: {
  keycloakUserId: string;
  username: string;
}): Promise<{
  passwordChangedAt: Date | null;
  totpVerifiedAt: Date | null;
}> {
  const supers = await listSuperAdminUsers();
  if (supers.length > 1) {
    throw Object.assign(new Error("Singleton Super Admin violated"), {
      code: "SINGLETON_VIOLATED",
    });
  }
  if (supers.length === 1 && supers[0].id !== input.keycloakUserId) {
    throw Object.assign(new Error("Another Super Admin already exists"), {
      code: "SINGLETON_VIOLATED",
    });
  }

  return withAdminTransaction(async (client) => {
    const existing = await client.query<{
      keycloak_user_id: string;
      password_changed_at: Date | null;
      totp_verified_at: Date | null;
    }>(`SELECT keycloak_user_id, password_changed_at, totp_verified_at
        FROM admin_super_admin_singleton WHERE singleton_key = 'super_admin' FOR UPDATE`);
    const row = existing.rows[0];
    if (row && row.keycloak_user_id !== input.keycloakUserId) {
      throw Object.assign(new Error("Singleton Super Admin already registered"), {
        code: "SINGLETON_VIOLATED",
      });
    }
    if (!row) {
      await client.query(
        `INSERT INTO admin_super_admin_singleton (
          singleton_key, keycloak_user_id, username, password_changed_at, totp_verified_at, created_at, updated_at
        ) VALUES ('super_admin', $1, $2, NULL, NULL, NOW(), NOW())`,
        [input.keycloakUserId, input.username],
      );
      return { passwordChangedAt: null, totpVerifiedAt: null };
    }
    return {
      passwordChangedAt: row.password_changed_at,
      totpVerifiedAt: row.totp_verified_at,
    };
  });
}

function deriveState(
  passwordChangedAt: Date | null,
  totpVerifiedAt: Date | null,
): SessionState {
  if (!passwordChangedAt) return "setup_password";
  if (!totpVerifiedAt) return "setup_totp";
  return "active";
}

async function createSession(input: {
  keycloakUserId: string;
  state: SessionState;
  accessToken?: string | null;
  refreshToken?: string | null;
}): Promise<string> {
  const sessionId = randomUUID();
  const now = new Date();
  await query(
    `INSERT INTO admin_auth_session (
      session_id, keycloak_user_id, state, created_at, last_activity_at, absolute_expires_at,
      pending_totp_secret_ciphertext, refresh_token_ciphertext, access_token_ciphertext
    ) VALUES ($1,$2,$3,NOW(),NOW(),$4,NULL,$5,$6)`,
    [
      sessionId,
      input.keycloakUserId,
      input.state,
      new Date(now.getTime() + SESSION_ABS_MS).toISOString(),
      input.refreshToken ? seal(input.refreshToken) : null,
      input.accessToken ? seal(input.accessToken) : null,
    ],
  );
  return sessionId;
}

export type LoginAdminResult =
  | {
      ok: true;
      requireTotp: true;
      challengeId: string;
      username: string;
    }
  | {
      ok: true;
      requireTotp?: false;
      sessionId: string;
      state: SessionState;
      username: string;
    }
  | { ok: false; code: string; message: string };

async function createLoginChallenge(input: {
  username: string;
  password: string;
  keycloakUserId?: string | null;
}): Promise<string> {
  const challengeId = randomUUID();
  const expires = new Date(Date.now() + LOGIN_CHALLENGE_TTL_MS);
  await query(
    `INSERT INTO admin_login_challenge (
      challenge_id, username, password_ciphertext, keycloak_user_id, created_at, expires_at
    ) VALUES ($1,$2,$3,$4,NOW(),$5)`,
    [
      challengeId,
      input.username,
      seal(input.password),
      input.keycloakUserId || null,
      expires.toISOString(),
    ],
  );
  return challengeId;
}

async function loadLoginChallenge(challengeId: string | undefined): Promise<{
  challengeId: string;
  username: string;
  password: string;
  keycloakUserId: string | null;
} | null> {
  if (!challengeId) return null;
  const { rows } = await query<{
    challenge_id: string;
    username: string;
    password_ciphertext: string;
    keycloak_user_id: string | null;
    expires_at: Date;
    consumed_at: Date | null;
  }>(
    `SELECT challenge_id, username, password_ciphertext, keycloak_user_id, expires_at, consumed_at
     FROM admin_login_challenge WHERE challenge_id = $1`,
    [challengeId],
  );
  const row = rows[0];
  if (!row || row.consumed_at) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) return null;
  return {
    challengeId: row.challenge_id,
    username: row.username,
    password: openSealed(row.password_ciphertext),
    keycloakUserId: row.keycloak_user_id,
  };
}

async function consumeLoginChallenge(challengeId: string): Promise<void> {
  await query(
    `UPDATE admin_login_challenge SET consumed_at = NOW()
     WHERE challenge_id = $1 AND consumed_at IS NULL`,
    [challengeId],
  );
}

export async function cancelLoginChallenge(
  challengeId: string | undefined,
): Promise<void> {
  if (!challengeId) return;
  await consumeLoginChallenge(challengeId);
}

async function issueTotpChallenge(input: {
  username: string;
  password: string;
  keycloakUserId?: string | null;
  ipAddress?: string;
}): Promise<LoginAdminResult> {
  const challengeId = await createLoginChallenge({
    username: input.username,
    password: input.password,
    keycloakUserId: input.keycloakUserId,
  });
  await writeAdminAudit({
    adminActorId: input.keycloakUserId || input.username,
    action: "admin.login",
    status: "challenge",
    ipAddress: input.ipAddress,
    detail: { step: "totp_required" },
  });
  return {
    ok: true,
    requireTotp: true,
    challengeId,
    username: input.username,
  };
}

async function loadSetupMarkers(keycloakUserId: string): Promise<{
  passwordChangedAt: Date | null;
  totpVerifiedAt: Date | null;
} | null> {
  const { rows } = await query<{
    password_changed_at: Date | null;
    totp_verified_at: Date | null;
  }>(
    `SELECT password_changed_at, totp_verified_at
     FROM admin_super_admin_singleton WHERE keycloak_user_id = $1`,
    [keycloakUserId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    passwordChangedAt: row.password_changed_at,
    totpVerifiedAt: row.totp_verified_at,
  };
}

/**
 * When Admin DB says TOTP is not enrolled, residual IdP OTP must never trigger a
 * step-up challenge. Strip leftovers after Keycloak accepted the password
 * (TOTP_REQUIRED) so the restricted setup journey can continue.
 */
async function healResidualIdpOtpForSetup(input: {
  username: string;
  password: string;
  userId: string;
}): Promise<Awaited<ReturnType<typeof passwordGrant>>> {
  try {
    await deleteOtpCredentials(input.userId);
  } catch (err) {
    return {
      ok: false,
      code: "IDP_OTP_RESIDUAL",
      message: `حساب در وضعیت راه‌اندازی است اما اعتبار یک‌بارمصرف قبلی در سامانه هویت باقی مانده است (${String(
        (err as Error)?.message || err,
      ).slice(0, 160)})`,
    };
  }
  return passwordGrant({
    username: input.username,
    password: input.password,
  });
}

function idpMfaSatisfied(payload: Record<string, unknown>): boolean {
  const raw = payload.amr;
  const values = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return values.some((value) => /otp|totp|mfa/i.test(String(value)));
}

function audienceMatches(aud: unknown, clientId: string): boolean {
  if (!clientId) return false;
  if (typeof aud === "string") return aud === clientId;
  if (Array.isArray(aud)) return aud.some((value) => String(value) === clientId);
  return false;
}

async function finalizeLoginAfterGrant(input: {
  accessToken: string;
  refreshToken?: string | null;
  fallbackUsername: string;
  totp?: string;
  idpMfaSatisfied?: boolean;
  ipAddress?: string;
}): Promise<LoginAdminResult> {
  const payload = decodeJwtPayload(input.accessToken);
  const keycloakUserId = String(payload.sub || "");
  const username = String(payload.preferred_username || input.fallbackUsername);
  if (!keycloakUserId) {
    return { ok: false, code: "INVALID_TOKEN", message: "Token missing subject" };
  }

  let setup;
  try {
    setup = await ensureSingletonRow({ keycloakUserId, username });
  } catch (err) {
    const code = (err as { code?: string }).code || "SINGLETON_VIOLATED";
    await writeAdminAudit({
      adminActorId: keycloakUserId,
      action: "admin.login",
      status: "denied",
      detail: { code },
    });
    return { ok: false, code, message: "بررسی حساب مدیر ارشد ناموفق بود." };
  }

  const state = deriveState(setup.passwordChangedAt, setup.totpVerifiedAt);

  // Active accounts require a verified TOTP on each subsequent sign-in (D-130).
  // OIDC may satisfy that only with an IdP amr signal. Password grant still passes `totp`.
  if (state === "active" && !input.totp && !input.idpMfaSatisfied) {
    return {
      ok: false,
      code: "TOTP_REQUIRED_INTERNAL",
      message: "TOTP required",
    };
  }

  await query(
    `UPDATE admin_auth_session SET revoked_at = NOW()
     WHERE keycloak_user_id = $1 AND revoked_at IS NULL`,
    [keycloakUserId],
  );

  const sessionId = await createSession({
    keycloakUserId,
    state,
    accessToken: input.accessToken,
    refreshToken: input.refreshToken || null,
  });

  await writeAdminAudit({
    adminActorId: keycloakUserId,
    action: "admin.login",
    status: "success",
    ipAddress: input.ipAddress,
    detail: { state },
  });

  return { ok: true, sessionId, state, username };
}

/**
 * Finish Admin login after Authorization Code + PKCE.
 * Does not accept a main-plane issuer, audience, or client.
 * Active sessions still require IdP MFA (`amr`) or they are refused.
 * Setup password / TOTP gates stay in the Admin DB (D-130).
 */
export async function completeOidcAuthorizationLogin(input: {
  accessToken: string;
  refreshToken?: string | null;
  idToken?: string | null;
  ipAddress?: string;
}): Promise<LoginAdminResult> {
  if (process.env.ADMIN_OIDC_FLOW !== "authorization_code_pkce") {
    return {
      ok: false,
      code: "OIDC_FLOW_DISABLED",
      message: "Authorization code login is not enabled",
    };
  }
  const payload = decodeJwtPayload(input.accessToken);
  const expected = String(process.env.ADMIN_OIDC_ISSUER || "").replace(/\/$/, "");
  const iss = String(payload.iss || "").replace(/\/$/, "");
  if (!expected || iss !== expected) {
    return {
      ok: false,
      code: "INVALID_TOKEN",
      message: "Issuer is not the Admin identity provider",
    };
  }
  if (
    rejectMainTokenOnAdmin({
      iss: typeof payload.iss === "string" ? payload.iss : undefined,
      azp: typeof payload.azp === "string" ? payload.azp : undefined,
      aud:
        typeof payload.aud === "string" || Array.isArray(payload.aud)
          ? (payload.aud as string | string[])
          : undefined,
    })
  ) {
    return {
      ok: false,
      code: "MAIN_PLANE_TOKEN",
      message: "Main-plane tokens are rejected",
    };
  }
  const clientId = process.env.ADMIN_OIDC_CLIENT_ID || "hamsu-admin-panel";
  const azp = typeof payload.azp === "string" ? payload.azp : "";
  if (!audienceMatches(payload.aud, clientId) && azp !== clientId) {
    return {
      ok: false,
      code: "INVALID_TOKEN",
      message: "Token audience is not the Admin Panel",
    };
  }
  const exp = Number(payload.exp || 0);
  if (!Number.isFinite(exp) || exp * 1000 <= Date.now()) {
    return { ok: false, code: "INVALID_TOKEN", message: "Token is expired" };
  }
  const subject = String(payload.sub || "");
  if (process.env.ADMIN_IDP_VENDOR === "authentik") {
    const user = await findAuthentikUserById(subject);
    if (!user || !user.enabled) {
      return { ok: false, code: "ACCOUNT_DISABLED", message: "Account is disabled" };
    }
  }
  const idPayload = input.idToken ? decodeJwtPayload(input.idToken) : {};
  return finalizeLoginAfterGrant({
    accessToken: input.accessToken,
    refreshToken: input.refreshToken || null,
    fallbackUsername: String(
      payload.preferred_username || payload.email || "admin",
    ),
    idpMfaSatisfied: idpMfaSatisfied(idPayload),
    ipAddress: input.ipAddress,
  });
}

/**
 * Admin Panel login (D-130).
 * Step 1: username + password → setup session, or TOTP challenge ticket (not an error).
 * Step 2: challenge cookie + TOTP → full session after IdP verification.
 */
export async function loginAdmin(input: {
  username?: string;
  password?: string;
  totp?: string;
  challengeId?: string;
  ipAddress?: string;
}): Promise<LoginAdminResult> {
  const challenge = await loadLoginChallenge(input.challengeId);
  const totp = input.totp?.trim() || undefined;

  // Step 2 — complete TOTP challenge.
  if (challenge && totp) {
    let grant = await passwordGrant({
      username: challenge.username,
      password: challenge.password,
      totp,
    });
    if (!grant.ok && grant.code === "SETUP_REQUIRED") {
      const user = await findUserByUsername(challenge.username);
      if (user?.id) {
        try {
          await clearIdpRequiredActions(user.id);
          grant = await passwordGrant({
            username: challenge.username,
            password: challenge.password,
            totp,
          });
        } catch {
          /* keep original failure */
        }
      }
    }
    if (!grant.ok) {
      await writeAdminAudit({
        adminActorId: challenge.keycloakUserId || challenge.username,
        action: "admin.login",
        status: "failure",
        ipAddress: input.ipAddress,
        detail: { code: grant.code, step: "totp" },
      });
      return {
        ok: false,
        code: grant.code === "INVALID_CREDENTIALS" ? "INVALID_TOTP" : grant.code,
        message:
          grant.code === "INVALID_CREDENTIALS"
            ? "کد تایید دو مرحله‌ای نادرست است."
            : grant.message,
      };
    }
    await consumeLoginChallenge(challenge.challengeId);
    return finalizeLoginAfterGrant({
      accessToken: grant.tokens.access_token,
      refreshToken: grant.tokens.refresh_token || null,
      fallbackUsername: challenge.username,
      totp,
      ipAddress: input.ipAddress,
    });
  }

  if (challenge && !totp) {
    return {
      ok: true,
      requireTotp: true,
      challengeId: challenge.challengeId,
      username: challenge.username,
    };
  }

  const username = String(input.username || "").trim();
  const password = String(input.password || "");
  if (!username || !password) {
    return {
      ok: false,
      code: "VALIDATION",
      message: "نام کاربری و کلمه عبور الزامی است.",
    };
  }

  // One-shot login (username + password + totp) still supported for API clients.
  let grant = await passwordGrant({
    username,
    password,
    totp,
  });

  const idpUser = await findUserByUsername(username);
  const setupMarkers = idpUser?.id ? await loadSetupMarkers(idpUser.id) : null;
  const pendingSetup =
    !setupMarkers ||
    !setupMarkers.passwordChangedAt ||
    !setupMarkers.totpVerifiedAt;

  if (!grant.ok && grant.code === "SETUP_REQUIRED") {
    if (idpUser?.id) {
      try {
        await clearIdpRequiredActions(idpUser.id);
        grant = await passwordGrant({ username, password, totp });
      } catch {
        /* fall through */
      }
    }
  }

  // Residual IdP OTP while product setup is incomplete — heal, never step-up.
  if (!grant.ok && !totp && grant.code === "TOTP_REQUIRED" && pendingSetup && idpUser?.id) {
    grant = await healResidualIdpOtpForSetup({
      username,
      password,
      userId: idpUser.id,
    });
  }

  // Step-up TOTP only for accounts that completed setup (ACTIVE). Never for PENDING_SETUP.
  if (!grant.ok && !totp && !pendingSetup) {
    const enrolled = Boolean(setupMarkers?.totpVerifiedAt);
    if (grant.code === "TOTP_REQUIRED" || (grant.code === "INVALID_CREDENTIALS" && enrolled)) {
      return issueTotpChallenge({
        username,
        password,
        keycloakUserId: idpUser?.id,
        ipAddress: input.ipAddress,
      });
    }
  }

  if (!grant.ok) {
    await writeAdminAudit({
      adminActorId: username,
      action: "admin.login",
      status: "failure",
      ipAddress: input.ipAddress,
      detail: { code: grant.code, pendingSetup },
    });
    return {
      ok: false,
      code: grant.code,
      message:
        grant.code === "SETUP_REQUIRED"
          ? "راه‌اندازی حساب در سامانه هویت ادمین ناقص است."
          : grant.code === "INVALID_CREDENTIALS"
            ? "نام کاربری یا کلمه عبور نادرست است."
            : grant.code === "IDP_OTP_RESIDUAL"
              ? grant.message
              : grant.message,
    };
  }

  const payload = decodeJwtPayload(grant.tokens.access_token);
  const keycloakUserId = String(payload.sub || "");
  let setup;
  try {
    setup = await ensureSingletonRow({
      keycloakUserId,
      username: String(payload.preferred_username || username),
    });
  } catch (err) {
    const code = (err as { code?: string }).code || "SINGLETON_VIOLATED";
    return { ok: false, code, message: "بررسی حساب مدیر ارشد ناموفق بود." };
  }
  const state = deriveState(setup.passwordChangedAt, setup.totpVerifiedAt);

  // ACTIVE only — setup states get an ephemeral setup session, never require_totp.
  if (state === "active" && !totp) {
    return issueTotpChallenge({
      username,
      password,
      keycloakUserId,
      ipAddress: input.ipAddress,
    });
  }

  return finalizeLoginAfterGrant({
    accessToken: grant.tokens.access_token,
    refreshToken: grant.tokens.refresh_token || null,
    fallbackUsername: username,
    totp,
    ipAddress: input.ipAddress,
  });
}

export async function loadSession(
  sessionId: string | undefined,
): Promise<AdminSession | null> {
  if (!sessionId) return null;
  const { rows } = await query<{
    session_id: string;
    keycloak_user_id: string;
    state: SessionState;
    absolute_expires_at: Date;
    last_activity_at: Date;
    revoked_at: Date | null;
    access_token_ciphertext: string | null;
  }>(
    `SELECT session_id, keycloak_user_id, state, absolute_expires_at, last_activity_at,
            revoked_at, access_token_ciphertext
     FROM admin_auth_session WHERE session_id = $1`,
    [sessionId],
  );
  const row = rows[0];
  if (!row || row.revoked_at) return null;
  if (new Date(row.absolute_expires_at).getTime() <= Date.now()) return null;
  if (new Date(row.last_activity_at).getTime() <= Date.now() - SESSION_IDLE_MS) {
    return null;
  }

  const singleton = await query<{
    username: string;
    password_changed_at: Date | null;
    totp_verified_at: Date | null;
  }>(
    `SELECT username, password_changed_at, totp_verified_at
     FROM admin_super_admin_singleton WHERE keycloak_user_id = $1`,
    [row.keycloak_user_id],
  );
  const s = singleton.rows[0];
  if (!s) return null;
  if (process.env.ADMIN_IDP_VENDOR === "authentik") {
    const user = await findAuthentikUserById(row.keycloak_user_id);
    if (!user || !user.enabled) {
      await query(
        `UPDATE admin_auth_session SET revoked_at = NOW()
         WHERE session_id = $1 AND revoked_at IS NULL`,
        [sessionId],
      );
      return null;
    }
  }
  const expected = deriveState(s.password_changed_at, s.totp_verified_at);
  if (expected !== row.state) {
    await query(`UPDATE admin_auth_session SET state = $2 WHERE session_id = $1`, [
      sessionId,
      expected,
    ]);
    row.state = expected;
  }

  await query(
    `UPDATE admin_auth_session SET last_activity_at = NOW() WHERE session_id = $1 AND revoked_at IS NULL`,
    [sessionId],
  );

  return {
    sessionId: row.session_id,
    keycloakUserId: row.keycloak_user_id,
    username: s.username,
    state: row.state,
    accessToken: row.access_token_ciphertext
      ? openSealed(row.access_token_ciphertext)
      : null,
  };
}

export async function changePassword(input: {
  session: AdminSession;
  currentPassword: string;
  newPassword: string;
}): Promise<{ ok: true } | { ok: false; code: string; message: string }> {
  if (input.session.state !== "setup_password") {
    return { ok: false, code: "INVALID_STATE", message: "Password setup is not the current step" };
  }
  if (input.newPassword.length < 8) {
    return {
      ok: false,
      code: "VALIDATION",
      message: "New password must be at least 8 characters",
    };
  }
  if (input.newPassword === input.currentPassword) {
    return {
      ok: false,
      code: "VALIDATION",
      message: "New password must differ from the current password",
    };
  }
  if (input.newPassword === "hamsuadmin") {
    return {
      ok: false,
      code: "VALIDATION",
      message: "Development bootstrap password cannot be reused",
    };
  }

  if (process.env.ADMIN_IDP_VENDOR === "authentik") {
    const ok = await authentikVerifyCurrentPassword(
      input.session.username,
      input.currentPassword,
    );
    if (!ok) {
      return { ok: false, code: "INVALID_CREDENTIALS", message: "Current password is incorrect" };
    }
  } else {
    const verify = await passwordGrant({
      username: input.session.username,
      password: input.currentPassword,
    });
    if (!verify.ok) {
      return { ok: false, code: "INVALID_CREDENTIALS", message: "Current password is incorrect" };
    }
  }

  await resetUserPassword(input.session.keycloakUserId, input.newPassword);
  await logoutAllUserSessions(input.session.keycloakUserId);

  await query(
    `UPDATE admin_super_admin_singleton
     SET password_changed_at = NOW(), updated_at = NOW()
     WHERE keycloak_user_id = $1`,
    [input.session.keycloakUserId],
  );
  await query(
    `UPDATE admin_auth_session SET state = 'setup_totp',
      access_token_ciphertext = NULL, refresh_token_ciphertext = NULL
     WHERE session_id = $1`,
    [input.session.sessionId],
  );
  // Keep this setup session; revoke others.
  await query(
    `UPDATE admin_auth_session SET revoked_at = NOW()
     WHERE keycloak_user_id = $1 AND session_id <> $2 AND revoked_at IS NULL`,
    [input.session.keycloakUserId, input.session.sessionId],
  );

  await writeAdminAudit({
    adminActorId: input.session.keycloakUserId,
    action: "admin.setup.password_change",
    status: "success",
  });
  return { ok: true };
}

export async function startTotpEnrollment(session: AdminSession): Promise<{
  secret: string;
  otpauthUrl: string;
}> {
  if (session.state !== "setup_totp") {
    throw Object.assign(new Error("TOTP setup is not the current step"), {
      code: "INVALID_STATE",
    });
  }
  const { rows } = await query<{ pending_totp_secret_ciphertext: string | null }>(
    `SELECT pending_totp_secret_ciphertext FROM admin_auth_session
     WHERE session_id = $1 AND revoked_at IS NULL`,
    [session.sessionId],
  );
  const existing = rows[0]?.pending_totp_secret_ciphertext
    ? openSealed(rows[0].pending_totp_secret_ciphertext)
    : null;
  const secret = existing || generateTotpSecret();
  if (!existing) {
    await query(
      `UPDATE admin_auth_session
       SET pending_totp_secret_ciphertext = $2
       WHERE session_id = $1 AND revoked_at IS NULL`,
      [session.sessionId, seal(secret)],
    );
    await writeAdminAudit({
      adminActorId: session.keycloakUserId,
      action: "admin.setup.totp_start",
      status: "success",
    });
  }
  return { secret, otpauthUrl: totpOtpauthUrl(secret, session.username) };
}

export async function verifyTotpEnrollment(input: {
  session: AdminSession;
  code: string;
}): Promise<{ ok: true } | { ok: false; code: string; message: string }> {
  if (input.session.state !== "setup_totp") {
    return { ok: false, code: "INVALID_STATE", message: "TOTP setup is not the current step" };
  }
  const { rows } = await query<{ pending_totp_secret_ciphertext: string | null }>(
    `SELECT pending_totp_secret_ciphertext FROM admin_auth_session WHERE session_id = $1`,
    [input.session.sessionId],
  );
  const sealed = rows[0]?.pending_totp_secret_ciphertext;
  if (!sealed) {
    return {
      ok: false,
      code: "ENROLLMENT_NOT_STARTED",
      message: "Start TOTP enrollment before verifying a code",
    };
  }
  const secret = openSealed(sealed);
  if (!verifyTotp(secret, input.code)) {
    await writeAdminAudit({
      adminActorId: input.session.keycloakUserId,
      action: "admin.setup.totp_verify",
      status: "failure",
      detail: { reason: "invalid_code" },
    });
    return { ok: false, code: "INVALID_TOTP", message: "Invalid TOTP code" };
  }

  try {
    await putOtpCredential(input.session.keycloakUserId, secret);
  } catch (err) {
    await writeAdminAudit({
      adminActorId: input.session.keycloakUserId,
      action: "admin.setup.totp_verify",
      status: "failure",
      detail: { reason: "idp_otp_register_failed" },
    });
    return {
      ok: false,
      code: "IDP_OTP_REGISTER_FAILED",
      message: `Authenticator code was valid but Admin IdP could not store the TOTP credential (${String(
        (err as Error)?.message || err,
      ).slice(0, 220)})`,
    };
  }
  await query(
    `UPDATE admin_super_admin_singleton
     SET totp_verified_at = NOW(), updated_at = NOW()
     WHERE keycloak_user_id = $1`,
    [input.session.keycloakUserId],
  );
  // Setup complete — promote this session to active and keep the primary cookie.
  await query(
    `UPDATE admin_auth_session
     SET state = 'active',
         pending_totp_secret_ciphertext = NULL
     WHERE session_id = $1`,
    [input.session.sessionId],
  );
  await query(
    `UPDATE admin_auth_session SET revoked_at = NOW()
     WHERE keycloak_user_id = $1 AND session_id <> $2 AND revoked_at IS NULL`,
    [input.session.keycloakUserId, input.session.sessionId],
  );
  await writeAdminAudit({
    adminActorId: input.session.keycloakUserId,
    action: "admin.setup.totp_verify",
    status: "success",
  });
  return { ok: true };
}

export async function logoutSession(session: AdminSession | null): Promise<void> {
  if (!session) return;
  const { rows } = await query<{ refresh_token_ciphertext: string | null }>(
    `SELECT refresh_token_ciphertext FROM admin_auth_session WHERE session_id = $1`,
    [session.sessionId],
  );
  const sealed = rows[0]?.refresh_token_ciphertext;
  if (sealed) {
    try {
      await logoutRefreshToken(openSealed(sealed));
    } catch {
      /* ignore */
    }
  }
  await query(
    `UPDATE admin_auth_session SET revoked_at = NOW() WHERE session_id = $1`,
    [session.sessionId],
  );
  await writeAdminAudit({
    adminActorId: session.keycloakUserId,
    action: "admin.logout",
    status: "success",
  });
}

export async function assertNotPromoteSecondSuperAdmin(candidateUserId: string): Promise<void> {
  const supers = await listSuperAdminUsers();
  if (supers.some((u) => u.id !== candidateUserId)) {
    throw Object.assign(new Error("Promotion to Super Admin is prohibited"), {
      code: "SINGLETON_VIOLATED",
    });
  }
}

/** Used by recovery script path through shared module semantics (Node). */
export async function applyRecoveryReset(input: {
  keycloakUserId: string;
  username: string;
  temporaryPassword: string;
  operatorId: string;
}): Promise<void> {
  await withAdminTransaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('admin_super_admin_recovery'))");
    const { rows } = await client.query<{
      keycloak_user_id: string;
      username: string;
    }>(
      `SELECT keycloak_user_id, username FROM admin_super_admin_singleton
       WHERE singleton_key = 'super_admin' FOR UPDATE`,
    );
    const row = rows[0];
    if (!row) {
      throw Object.assign(new Error("Singleton Super Admin row missing"), {
        code: "ACCOUNT_MISSING",
      });
    }
    if (row.keycloak_user_id !== input.keycloakUserId) {
      throw Object.assign(new Error("Account mismatch"), { code: "ACCOUNT_AMBIGUOUS" });
    }

    const supers = await listSuperAdminUsers();
    if (supers.length !== 1 || supers[0].id !== input.keycloakUserId) {
      throw Object.assign(new Error("Singleton invariant violated"), {
        code: "SINGLETON_VIOLATED",
      });
    }

    await resetUserPassword(input.keycloakUserId, input.temporaryPassword);
    await deleteOtpCredentials(input.keycloakUserId);
    await clearIdpRequiredActions(input.keycloakUserId);
    await logoutAllUserSessions(input.keycloakUserId);

    await client.query(
      `UPDATE admin_super_admin_singleton
       SET password_changed_at = NULL,
           totp_verified_at = NULL,
           recovery_at = NOW(),
           updated_at = NOW()
       WHERE singleton_key = 'super_admin'`,
    );
    await client.query(
      `UPDATE admin_auth_session SET revoked_at = NOW()
       WHERE keycloak_user_id = $1 AND revoked_at IS NULL`,
      [input.keycloakUserId],
    );
    await client.query(
      `UPDATE admin_login_challenge SET consumed_at = NOW()
       WHERE consumed_at IS NULL
         AND (keycloak_user_id = $1 OR lower(username) = lower($2))`,
      [input.keycloakUserId, input.username],
    );
  });

  await writeAdminAudit({
    adminActorId: input.operatorId,
    action: "admin.recovery.reset",
    status: "success",
    targetResourceId: input.keycloakUserId,
    detail: { username: input.username },
  });
}
