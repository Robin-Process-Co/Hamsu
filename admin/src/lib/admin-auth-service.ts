import { randomUUID } from "crypto";
import { query, withAdminTransaction } from "./admin-db";
import { writeAdminAudit } from "./admin-audit";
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
const SESSION_ABS_MS = 12 * 60 * 60 * 1000;
const SESSION_IDLE_MS = 30 * 60 * 1000;

export function sessionCookieName(): string {
  return COOKIE;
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

export async function loginAdmin(input: {
  username: string;
  password: string;
  totp?: string;
  ipAddress?: string;
}): Promise<
  | { ok: true; sessionId: string; state: SessionState; username: string }
  | { ok: false; code: string; message: string }
> {
  let grant = await passwordGrant({
    username: input.username,
    password: input.password,
    totp: input.totp,
  });

  // IdP may attach VERIFY_PROFILE (etc.) which blocks ROPC; product setup lives in Admin DB.
  if (!grant.ok && grant.code === "SETUP_REQUIRED") {
    const user = await findUserByUsername(input.username);
    if (user?.id) {
      try {
        await clearIdpRequiredActions(user.id);
        grant = await passwordGrant({
          username: input.username,
          password: input.password,
          totp: input.totp,
        });
      } catch {
        /* fall through to original SETUP_REQUIRED failure */
      }
    }
  }

  // When IdP requires TOTP but caller omitted it, ask for TOTP (after password ok path).
  if (!grant.ok && grant.code === "TOTP_REQUIRED") {
    return { ok: false, code: "TOTP_REQUIRED", message: "TOTP code required" };
  }
  // Keycloak 26 password-grant with an enrolled OTP often returns invalid_grant
  // (not an OTP-specific error) when totp is omitted — prompt for TOTP instead.
  if (!grant.ok && grant.code === "INVALID_CREDENTIALS" && !input.totp) {
    const user = await findUserByUsername(input.username);
    if (user?.id) {
      const { rows } = await query<{ totp_verified_at: Date | null }>(
        `SELECT totp_verified_at FROM admin_super_admin_singleton
         WHERE keycloak_user_id = $1`,
        [user.id],
      );
      if (rows[0]?.totp_verified_at) {
        return { ok: false, code: "TOTP_REQUIRED", message: "TOTP code required" };
      }
    }
  }
  if (!grant.ok) {
    await writeAdminAudit({
      adminActorId: input.username,
      action: "admin.login",
      status: "failure",
      ipAddress: input.ipAddress,
      detail: { code: grant.code },
    });
    return {
      ok: false,
      code: grant.code,
      message:
        grant.code === "SETUP_REQUIRED"
          ? "Administrator account setup is incomplete in the identity provider"
          : grant.message,
    };
  }

  const payload = decodeJwtPayload(grant.tokens.access_token);
  const keycloakUserId = String(payload.sub || "");
  const username = String(payload.preferred_username || input.username);
  if (!keycloakUserId) {
    return { ok: false, code: "INVALID_TOKEN", message: "Token missing subject" };
  }

  const roles = Array.isArray(payload.realm_access)
    ? []
    : ((payload.realm_access as { roles?: string[] } | undefined)?.roles || []);
  // Also accept resource_access; Keycloak usually puts realm roles under realm_access.roles
  const realmRoles =
    roles.length > 0
      ? roles
      : ((payload.realm_access as { roles?: string[] } | undefined)?.roles ?? []);
  void realmRoles;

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
    return { ok: false, code, message: "Super Admin singleton check failed" };
  }

  const state = deriveState(setup.passwordChangedAt, setup.totpVerifiedAt);

  // Active accounts must present TOTP when IdP enforces it; if password grant succeeded
  // without totp while setup is complete, require totp at BFF when not supplied.
  if (state === "active" && !input.totp) {
    // Re-check: if password grant worked without totp, IdP may not yet have OTP.
    // Enforce product rule: subsequent sign-ins require TOTP after enrollment.
    return {
      ok: false,
      code: "TOTP_REQUIRED",
      message: "TOTP code required",
    };
  }

  if (state === "active" && input.totp) {
    // Prefer IdP-enforced totp; if grant already succeeded with totp, continue.
  }

  // Revoke prior sessions for this user (single operator).
  await query(
    `UPDATE admin_auth_session SET revoked_at = NOW()
     WHERE keycloak_user_id = $1 AND revoked_at IS NULL`,
    [keycloakUserId],
  );

  const sessionId = await createSession({
    keycloakUserId,
    state,
    accessToken: grant.tokens.access_token,
    refreshToken: grant.tokens.refresh_token || null,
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

  const verify = await passwordGrant({
    username: input.session.username,
    password: input.currentPassword,
  });
  if (!verify.ok) {
    return { ok: false, code: "INVALID_CREDENTIALS", message: "Current password is incorrect" };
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
  // Setup complete — revoke setup session so the next sign-in issues IdP tokens with TOTP.
  await query(
    `UPDATE admin_auth_session
     SET state = 'active',
         pending_totp_secret_ciphertext = NULL,
         revoked_at = NOW(),
         access_token_ciphertext = NULL,
         refresh_token_ciphertext = NULL
     WHERE session_id = $1`,
    [input.session.sessionId],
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
  });

  await writeAdminAudit({
    adminActorId: input.operatorId,
    action: "admin.recovery.reset",
    status: "success",
    targetResourceId: input.keycloakUserId,
    detail: { username: input.username },
  });
}
