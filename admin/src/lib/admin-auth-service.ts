import { randomUUID } from "crypto";
import { query, withAdminTransaction } from "./admin-db";
import { reportLostRecord, writeAdminAudit } from "./admin-audit";
import { countFailedSignIn, forgetFailedSignIns, signInWait } from "./admin-login-throttle";
import { findPrincipal, signInRefusal, type PrincipalKind } from "./admin-principal";
import { openSealed, seal } from "./crypto-box";
import {
  clearIdpRequiredActions,
  decodeJwtPayload,
  deleteOtpCredentials,
  findUserById,
  findUserByUsername,
  listSuperAdminUsers,
  logoutAllUserSessions,
  logoutRefreshToken,
  passwordGrant,
  putOtpCredential,
  resetUserPassword,
  verifyAdminPassword,
} from "./admin-idp";
import { PASSWORD_OUTCOME_UNKNOWN } from "./panel-write";
import { keepSessionAlive } from "./operator-token";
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

/** The one account that holds the Super Admin role at the identity provider, if any holds it. */
async function superAdminRoleHolder(): Promise<string | null> {
  let supers: Array<{ id: string; username: string }>;
  try {
    supers = await listSuperAdminUsers();
  } catch (err) {
    // A timeout carries a numeric code of its own.
    const given = (err as { code?: unknown }).code;
    const code = typeof given === "string" ? given : "IDP_SUPER_ADMIN_LIST_FAILED";
    throw Object.assign(
      new Error("Unable to verify Super Admin singleton against Admin IdP"),
      { code },
    );
  }
  if (supers.length > 1) {
    throw Object.assign(new Error("Singleton Super Admin violated"), {
      code: "SINGLETON_VIOLATED",
    });
  }
  return supers[0]?.id ?? null;
}

export async function ensureSingletonRow(input: {
  keycloakUserId: string;
  username: string;
}): Promise<{
  passwordChangedAt: Date | null;
  totpVerifiedAt: Date | null;
}> {
  const holder = await superAdminRoleHolder();
  if (holder && holder !== input.keycloakUserId) {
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
      // Only the holder of the role becomes the Super Admin of this panel, never whoever comes first.
      if (holder !== input.keycloakUserId) {
        throw Object.assign(new Error("This account does not hold the Super Admin role"), { code: "SINGLETON_VIOLATED" });
      }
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

const WRONG_CREDENTIALS = { ok: false, code: "INVALID_CREDENTIALS", message: "نام کاربری یا رمز عبور نادرست است." } as const;

/** Who signed in, by the subject the identity provider confirmed. Throws with a code when nobody may. */
async function establishPrincipal(input: {
  keycloakUserId: string;
  username: string;
}): Promise<{ kind: PrincipalKind; state: SessionState }> {
  const principal = await findPrincipal(input.keycloakUserId);
  const refusal = await signInRefusal(principal);
  if (refusal) throw Object.assign(new Error("This account may not sign in"), { code: refusal });
  if (principal?.kind === "operator") return { kind: "operator", state: "active" };
  const setup = await ensureSingletonRow(input);
  return { kind: "super_admin", state: deriveState(setup.passwordChangedAt, setup.totpVerifiedAt) };
}

/**
 * Whom a sign-in that names no confirmed account is recorded for: the account with that user name, or
 * "unknown". The text itself never becomes part of the record.
 */
async function recordedActor(username: string): Promise<string> {
  const { rows } = await query<{ id: string }>(
    `SELECT keycloak_user_id AS id FROM admin_super_admin_singleton WHERE lower(username) = lower($1)
     UNION ALL
     SELECT keycloak_user_id FROM admin_operator_account WHERE lower(username) = lower($1) AND keycloak_user_id IS NOT NULL
     LIMIT 1`,
    [username],
  );
  return rows[0]?.id ?? "unknown";
}

/** The reason is audited. The person learns no more than after a wrong password. */
async function refuseSignIn(code: string, accountId: string | null | undefined, username: string, ipAddress?: string): Promise<LoginAdminResult> {
  await writeAdminAudit({ adminActorId: accountId || await recordedActor(username), action: "admin.login", status: "denied", ipAddress, detail: { code } });
  if (code === "OPERATOR_NOT_ACTIVE" || code === "UNKNOWN_ADMIN_PRINCIPAL") {
    // Counted like a wrong password: otherwise the missing wait would tell that it was the right one.
    await countFailedSignIn(username, ipAddress);
    return WRONG_CREDENTIALS;
  }
  return { ok: false, code, message: "بررسی حساب مدیر ارشد ناموفق بود." };
}

/** An attempt that comes too early is not passed on to the identity provider. */
async function refuseTooEarly(username: string, ipAddress?: string): Promise<LoginAdminResult | null> {
  const seconds = await signInWait(username, ipAddress);
  if (seconds === 0) return null;
  await writeAdminAudit({ adminActorId: "unknown", action: "admin.login", status: "denied", ipAddress, detail: { code: "LOGIN_THROTTLED" } });
  return {
    ok: false,
    code: "LOGIN_THROTTLED",
    message: `تعداد تلاش‌های ناموفق زیاد بود. ${Math.ceil(seconds / 60).toLocaleString("fa-IR")} دقیقهٔ دیگر دوباره وارد شوید.`,
    retryAfterSeconds: seconds,
  };
}

async function createSession(input: {
  keycloakUserId: string;
  principalKind: PrincipalKind;
  state: SessionState;
  username?: string | null;
  accessToken?: string | null;
  refreshToken?: string | null;
}): Promise<string> {
  const sessionId = randomUUID();
  const now = new Date();
  await query(
    `INSERT INTO admin_auth_session (
      session_id, keycloak_user_id, state, created_at, last_activity_at, absolute_expires_at,
      pending_totp_secret_ciphertext, refresh_token_ciphertext, access_token_ciphertext, username, principal_kind
    ) VALUES ($1,$2,$3,NOW(),NOW(),$4,NULL,$5,$6,$7,$8)`,
    [
      sessionId,
      input.keycloakUserId,
      input.state,
      new Date(now.getTime() + SESSION_ABS_MS).toISOString(),
      input.refreshToken ? seal(input.refreshToken) : null,
      input.accessToken ? seal(input.accessToken) : null,
      input.username ?? null,
      input.principalKind,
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
  | { ok: false; code: string; message: string; retryAfterSeconds?: number };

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

type LoginChallengeRecord = {
  challengeId: string;
  username: string;
  password: string;
  keycloakUserId: string | null;
};

type LoginChallengeLookup =
  | { status: "missing" }
  | { status: "expired" }
  | { status: "consumed" }
  | { status: "valid"; challenge: LoginChallengeRecord };

/**
 * Resolve the short-lived login step-up ticket.
 * Distinguishes missing / expired / consumed so TOTP submissions never fall through
 * to username/password validation errors.
 */
async function lookupLoginChallenge(
  challengeId: string | undefined,
): Promise<LoginChallengeLookup> {
  if (!challengeId) return { status: "missing" };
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
  if (!row) return { status: "missing" };
  if (row.consumed_at) return { status: "consumed" };
  if (new Date(row.expires_at).getTime() <= Date.now()) return { status: "expired" };
  return {
    status: "valid",
    challenge: {
      challengeId: row.challenge_id,
      username: row.username,
      password: openSealed(row.password_ciphertext),
      keycloakUserId: row.keycloak_user_id,
    },
  };
}

function challengeStepFailure(
  status: "missing" | "expired" | "consumed",
): { ok: false; code: string; message: string } {
  if (status === "expired") {
    return {
      ok: false,
      code: "CHALLENGE_EXPIRED",
      message: "مهلت تأیید دو مرحله‌ای به پایان رسیده است. دوباره وارد شوید.",
    };
  }
  if (status === "consumed") {
    return {
      ok: false,
      code: "CHALLENGE_CONSUMED",
      message: "این مرحله ورود دیگر معتبر نیست. دوباره وارد شوید.",
    };
  }
  return {
    ok: false,
    code: "CHALLENGE_REQUIRED",
    message: "جلسه تأیید دو مرحله‌ای یافت نشد. دوباره از مرحله نام کاربری شروع کنید.",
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
    adminActorId: input.keycloakUserId || await recordedActor(input.username),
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

async function finalizeLoginAfterGrant(input: {
  accessToken: string;
  refreshToken?: string | null;
  fallbackUsername: string;
  totp?: string;
  ipAddress?: string;
}): Promise<LoginAdminResult> {
  const payload = decodeJwtPayload(input.accessToken);
  const keycloakUserId = String(payload.sub || "");
  const username = String(payload.preferred_username || input.fallbackUsername);
  if (!keycloakUserId) {
    return { ok: false, code: "INVALID_TOKEN", message: "Token missing subject" };
  }

  let established;
  try {
    established = await establishPrincipal({ keycloakUserId, username });
  } catch (err) {
    return refuseSignIn((err as { code?: string }).code || "SINGLETON_VIOLATED", keycloakUserId, input.fallbackUsername, input.ipAddress);
  }
  const { kind, state } = established;

  // Active accounts require a verified TOTP on each subsequent sign-in (D-130).
  if (state === "active" && !input.totp) {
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
    principalKind: kind,
    username,
    state,
    accessToken: input.accessToken,
    refreshToken: input.refreshToken || null,
  });

  await writeAdminAudit({
    adminActorId: keycloakUserId,
    action: "admin.login",
    status: "success",
    ipAddress: input.ipAddress,
    detail: { state, principal: kind },
  });
  await forgetFailedSignIns(input.fallbackUsername, input.ipAddress);

  return { ok: true, sessionId, state, username };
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
  const challengeLookup = await lookupLoginChallenge(input.challengeId);
  const totp = input.totp?.trim() || undefined;
  const username = String(input.username || "").trim();
  const password = String(input.password || "");
  const hasCredentials = Boolean(username && password);

  // Step 2 — browser TOTP step: challenge cookie + TOTP only (no password resend).
  if (totp && challengeLookup.status === "valid") {
    const challenge = challengeLookup.challenge;
    const tooEarly = await refuseTooEarly(challenge.username, input.ipAddress);
    if (tooEarly) return tooEarly;
    let grant = await passwordGrant({
      username: challenge.username,
      password: challenge.password,
      totp,
    });
    if (!grant.ok && grant.code === "SETUP_REQUIRED") {
      const user = await findUserByUsername(challenge.username);
      // The setup client may change the Super Admin's account and no other.
      if (user?.id && (await findPrincipal(user.id))?.kind === "super_admin") {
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
      if (grant.code === "INVALID_CREDENTIALS" || grant.code === "TOTP_REQUIRED") await countFailedSignIn(challenge.username, input.ipAddress);
      await writeAdminAudit({
        adminActorId: challenge.keycloakUserId || await recordedActor(challenge.username),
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
            : grant.code === "TOTP_REQUIRED"
              ? "کد تایید دو مرحله‌ای نادرست یا منقضی است."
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

  // TOTP without a usable challenge and without credentials — stage-specific error.
  if (totp && !hasCredentials) {
    const failedStatus =
      challengeLookup.status === "valid" ? "missing" : challengeLookup.status;
    const failure = challengeStepFailure(failedStatus);
    await writeAdminAudit({
      adminActorId: "unknown",
      action: "admin.login",
      status: "failure",
      ipAddress: input.ipAddress,
      detail: { code: failure.code, step: "totp" },
    });
    return failure;
  }

  // Challenge cookie without TOTP — restate step-up when still valid (GET /api/auth/challenge).
  // A stale cookie must not block a fresh username/password attempt.
  if (!hasCredentials) {
    if (challengeLookup.status === "valid") {
      return {
        ok: true,
        requireTotp: true,
        challengeId: challengeLookup.challenge.challengeId,
        username: challengeLookup.challenge.username,
      };
    }
    if (input.challengeId) {
      return challengeStepFailure(challengeLookup.status);
    }
    return {
      ok: false,
      code: "VALIDATION",
      message: "نام کاربری و رمز عبور الزامی است.",
    };
  }

  // Credentials step: IdP must accept the password before any TOTP challenge is issued.
  // Keycloak's full direct-grant (password+OTP) returns the same invalid_grant for a wrong
  // password and for a missing OTP, so never treat INVALID_CREDENTIALS as proof of password OK.
  const tooEarly = await refuseTooEarly(username, input.ipAddress);
  if (tooEarly) return tooEarly;
  const passwordCheck = await verifyAdminPassword({ username, password });
  if (!passwordCheck.ok) {
    if (passwordCheck.code === "INVALID_CREDENTIALS") await countFailedSignIn(username, input.ipAddress);
    await writeAdminAudit({
      adminActorId: await recordedActor(username),
      action: "admin.login",
      status: "failure",
      ipAddress: input.ipAddress,
      detail: {
        code:
          passwordCheck.code === "IDP_UNAVAILABLE"
            ? "IDP_UNAVAILABLE"
            : "INVALID_CREDENTIALS",
        step: "password",
      },
    });
    if (passwordCheck.code === "IDP_UNAVAILABLE") {
      return {
        ok: false,
        code: "IDP_UNAVAILABLE",
        message: "سامانه احراز هویت ادمین در حال حاضر در دسترس نیست.",
      };
    }
    return WRONG_CREDENTIALS;
  }

  const idpUser = await findUserByUsername(username);
  const principal = idpUser?.id ? await findPrincipal(idpUser.id) : null;
  const refusal = await signInRefusal(principal);
  if (refusal) return refuseSignIn(refusal, idpUser?.id, username, input.ipAddress);
  if (!principal) {
    // Nobody is registered yet. The steps below may change the account at the identity provider, so
    // whoever does not hold the role is refused before them.
    try {
      if (!idpUser?.id || (await superAdminRoleHolder()) !== idpUser.id) return refuseSignIn("SINGLETON_VIOLATED", idpUser?.id, username, input.ipAddress);
    } catch (err) {
      return refuseSignIn((err as { code?: string }).code || "SINGLETON_VIOLATED", idpUser?.id, username, input.ipAddress);
    }
  }
  const isOperator = principal?.kind === "operator";
  const pendingSetup =
    !principal ||
    (principal.kind === "super_admin" && (!principal.passwordChangedAt || !principal.totpVerifiedAt));

  // Active accounts: password already verified → issue TOTP challenge (no session yet).
  if (!totp && !pendingSetup) {
    return issueTotpChallenge({
      username,
      password,
      keycloakUserId: idpUser?.id,
      ipAddress: input.ipAddress,
    });
  }

  // Setup journey or one-shot username+password+totp: use the full Admin panel client.
  let grant = await passwordGrant({
    username,
    password,
    totp,
  });

  if (!grant.ok && grant.code === "SETUP_REQUIRED") {
    if (idpUser?.id && !isOperator) {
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

  if (!grant.ok) {
    if (grant.code === "INVALID_CREDENTIALS") await countFailedSignIn(username, input.ipAddress);
    await writeAdminAudit({
      adminActorId: idpUser?.id || await recordedActor(username),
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
            ? "نام کاربری یا رمز عبور نادرست است."
            : grant.code === "TOTP_REQUIRED"
              ? "کد تایید دو مرحله‌ای لازم است."
              : grant.code === "IDP_OTP_RESIDUAL"
                ? grant.message
                : "ورود انجام نشد. لطفاً دوباره تلاش کنید.",
    };
  }

  const payload = decodeJwtPayload(grant.tokens.access_token);
  const keycloakUserId = String(payload.sub || "");
  let established;
  try {
    established = await establishPrincipal({ keycloakUserId, username: String(payload.preferred_username || username) });
  } catch (err) {
    return refuseSignIn((err as { code?: string }).code || "SINGLETON_VIOLATED", keycloakUserId, username, input.ipAddress);
  }

  // Defense in depth: active + password verified + no totp must never create a session here.
  if (established.state === "active" && !totp) {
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

const SESSION_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * When set to "1", skip Admin IdP enablement probes (disposable integration DBs only).
 * Refused when NODE_ENV=production or HAMSU_APP_ENV is not development/test so an
 * ordinary deployment cannot weaken loadSession by setting the fixture flag.
 */
export function allowSessionTestFixture(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (env.HAMSU_ADMIN_SESSION_TEST_FIXTURE !== "1") return false;
  if (String(env.NODE_ENV || "").toLowerCase() === "production") return false;
  const appEnv = String(env.HAMSU_APP_ENV || "development").toLowerCase();
  if (appEnv !== "development" && appEnv !== "test") return false;
  return true;
}

async function revokeSessionRow(sessionId: string): Promise<void> {
  await query(
    `UPDATE admin_auth_session SET revoked_at = NOW()
     WHERE session_id = $1 AND revoked_at IS NULL`,
    [sessionId],
  );
}

/**
 * Load a server-side Admin session from the HttpOnly session cookie value.
 * Principal identity is `keycloak_user_id` from Admin DB — never trust a client-supplied username.
 * Super Admin setup gates come from `admin_super_admin_singleton`.
 * An operator needs an active account in the registry, read on every request, and an enabled account
 * in Admin IdP (unless test fixture mode). A session without `principal_kind` opens nothing.
 */
export async function loadSession(
  sessionId: string | undefined,
): Promise<AdminSession | null> {
  if (!sessionId) return null;
  const sid = String(sessionId).trim();
  if (!SESSION_ID_RE.test(sid)) return null;

  const { rows } = await query<{
    session_id: string;
    keycloak_user_id: string;
    state: SessionState;
    absolute_expires_at: Date;
    last_activity_at: Date;
    revoked_at: Date | null;
    access_token_ciphertext: string | null;
    renewable: boolean;
    principal_kind: PrincipalKind | null;
  }>(
    `SELECT session_id, keycloak_user_id, state, absolute_expires_at, last_activity_at,
            revoked_at, access_token_ciphertext, refresh_token_ciphertext IS NOT NULL AS renewable, principal_kind
     FROM admin_auth_session WHERE session_id = $1`,
    [sid],
  );
  const row = rows[0];
  if (!row || row.revoked_at) return null;
  if (new Date(row.absolute_expires_at).getTime() <= Date.now()) return null;
  if (new Date(row.last_activity_at).getTime() <= Date.now() - SESSION_IDLE_MS) {
    return null;
  }

  const principal = await findPrincipal(row.keycloak_user_id);
  if (!principal || principal.kind !== row.principal_kind) {
    await revokeSessionRow(sid);
    return null;
  }
  if (principal.kind === "super_admin") {
    // Authoritative Super Admin account store (D-130).
    const expected = deriveState(principal.passwordChangedAt, principal.totpVerifiedAt);
    if (expected !== row.state) {
      await query(`UPDATE admin_auth_session SET state = $2 WHERE session_id = $1`, [
        sid,
        expected,
      ]);
      row.state = expected;
    }
  } else {
    // Suspended, offboarded or sent back to setup: this session is over, also after a reactivation.
    if (principal.status !== "active" || row.state !== "active") {
      await revokeSessionRow(sid);
      return null;
    }
    if (!allowSessionTestFixture()) {
      let idpUser;
      try {
        idpUser = await findUserById(row.keycloak_user_id);
      } catch {
        return null; // Refused while the account cannot be checked; the session itself is kept.
      }
      if (!idpUser || !idpUser.enabled) {
        await revokeSessionRow(sid);
        return null;
      }
    }
  }

  let accessToken = row.access_token_ciphertext ? openSealed(row.access_token_ciphertext) : null;
  if (row.renewable) {
    const kept = await keepSessionAlive(sid, accessToken);
    if ("ended" in kept) {
      await revokeSessionRow(sid);
      return null;
    }
    accessToken = kept.token;
  }

  const { rowCount } = await query(
    `UPDATE admin_auth_session SET last_activity_at = NOW() WHERE session_id = $1 AND revoked_at IS NULL`,
    [sid],
  );
  if (!rowCount) return null; // Signed out while this request was running.

  return {
    sessionId: row.session_id,
    keycloakUserId: row.keycloak_user_id,
    username: principal.username,
    state: row.state,
    accessToken,
  };
}

/** Policy of the Admin realm (D-164); Keycloak enforces it, this check only answers earlier. */
const PASSWORD_POLICY_MESSAGE =
  "رمز عبور جدید باید حداقل ۱۴ نویسه باشد، با نام کاربری یکسان نباشد و از پنج رمز آخر نباشد.";

export async function changePassword(input: {
  session: AdminSession;
  currentPassword: string;
  newPassword: string;
}): Promise<{ ok: true } | { ok: false; code: string; message: string }> {
  if (input.session.state !== "setup_password") {
    return { ok: false, code: "INVALID_STATE", message: "Password setup is not the current step" };
  }
  if (input.newPassword.length < 14) {
    return {
      ok: false,
      code: "VALIDATION",
      message: PASSWORD_POLICY_MESSAGE,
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
    if (verify.code === "IDP_UNAVAILABLE") return verify;
    return { ok: false, code: "INVALID_CREDENTIALS", message: "رمز عبور فعلی نادرست است." };
  }

  const unconfirmed = {
    ok: false,
    code: "OUTCOME_UNKNOWN",
    message: PASSWORD_OUTCOME_UNKNOWN,
  } as const;
  try {
    await resetUserPassword(input.session.keycloakUserId, input.newPassword);
  } catch (err) {
    if ((err as { code?: string }).code !== "PASSWORD_POLICY") return unconfirmed;
    return { ok: false, code: "VALIDATION", message: PASSWORD_POLICY_MESSAGE };
  }
  // From here on the password has changed: no failure below may be reported as "not changed".
  try {
    return await finishPasswordChange(input);
  } catch {
    return unconfirmed; // The step stays open: older sessions may still exist.
  }
}

/** What follows an accepted new password: every older session ends, and the setup session goes on. */
async function finishPasswordChange(input: { session: AdminSession; newPassword: string }): Promise<{ ok: true }> {
  // Dropped before the sign-out, so that a page read in between has nothing to renew.
  await query(
    `UPDATE admin_auth_session SET access_token_ciphertext = NULL, refresh_token_ciphertext = NULL
     WHERE session_id = $1`,
    [input.session.sessionId],
  );
  await logoutAllUserSessions(input.session.keycloakUserId);
  // Keep this setup session; revoke others, before the step counts as done.
  await query(
    `UPDATE admin_auth_session SET revoked_at = NOW()
     WHERE keycloak_user_id = $1 AND session_id <> $2 AND revoked_at IS NULL`,
    [input.session.keycloakUserId, input.session.sessionId],
  );

  await query(
    `UPDATE admin_super_admin_singleton
     SET password_changed_at = NOW(), updated_at = NOW()
     WHERE keycloak_user_id = $1`,
    [input.session.keycloakUserId],
  );
  // The sign-out above ended the tokens of this setup session as well. It continues with those of
  // the new password; otherwise the first command after setup would find no session to act in.
  const renewed = await passwordGrant({
    username: input.session.username,
    password: input.newPassword,
  }).catch(() => null);
  const tokens = renewed?.ok ? renewed.tokens : null;
  const stored = await query(
    `UPDATE admin_auth_session SET state = 'setup_totp',
      access_token_ciphertext = $2, refresh_token_ciphertext = $3
     WHERE session_id = $1 AND revoked_at IS NULL RETURNING session_id`,
    [
      input.session.sessionId,
      tokens?.access_token ? seal(tokens.access_token) : null,
      tokens?.refresh_token ? seal(tokens.refresh_token) : null,
    ],
  );
  if (stored.rows.length === 0 && tokens?.refresh_token) await logoutRefreshToken(tokens.refresh_token);

  await writeAdminAudit({
    adminActorId: input.session.keycloakUserId,
    action: "admin.setup.password_change",
    status: "success",
  }).catch(reportLostRecord("admin.setup.password_change"));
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
      message: "کد درست بود، اما ثبت آن در سامانهٔ هویت تأیید نشد. در همین صفحه کد تازهٔ برنامه را دوباره وارد کنید.",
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

/** `null`: the panel held nothing to end at the identity provider. */
export type SignOutResult = { identityProviderSignedOut: boolean | null };

/**
 * Ends a panel session by its id. It needs no valid session and no answer from the identity
 * provider: during an outage an operator must still be able to leave. The provider's session is
 * ended afterwards, and the result says whether the provider confirmed that.
 */
export async function endSession(sessionId: string | undefined | null): Promise<SignOutResult> {
  const sid = String(sessionId || "").trim();
  if (!SESSION_ID_RE.test(sid)) return { identityProviderSignedOut: null };
  const { rows } = await query<{ keycloak_user_id: string; refresh_token_ciphertext: string | null }>(
    `UPDATE admin_auth_session SET revoked_at = COALESCE(revoked_at, NOW())
     WHERE session_id = $1 RETURNING keycloak_user_id, refresh_token_ciphertext`,
    [sid],
  );
  const row = rows[0];
  if (!row) return { identityProviderSignedOut: null };
  let identityProviderSignedOut: boolean | null = null;
  if (row.refresh_token_ciphertext) {
    try {
      identityProviderSignedOut = await logoutRefreshToken(openSealed(row.refresh_token_ciphertext));
    } catch {
      identityProviderSignedOut = false;
    }
  }
  // The session is over; a lost audit row must not be reported as a failed sign-out.
  await writeAdminAudit({
    adminActorId: row.keycloak_user_id,
    action: "admin.logout",
    status: "success",
    detail: { panelSession: "ended", identityProvider: identityProviderSignedOut === null ? "none" : identityProviderSignedOut ? "confirmed" : "unconfirmed" },
  }).catch(() => console.error(JSON.stringify({ level: "error", service: "admin-panel", event: "admin_audit_write_failed", action: "admin.logout" })));
  return { identityProviderSignedOut };
}

export async function logoutSession(session: AdminSession | null): Promise<SignOutResult> {
  return endSession(session?.sessionId);
}

/**
 * Asks the identity provider whether the operator's account still exists and is enabled, for writes
 * the panel makes itself. Commands to a service prove the same with their operator token.
 */
export async function operatorStanding(session: AdminSession): Promise<"confirmed" | "refused" | "unavailable"> {
  if (allowSessionTestFixture()) return "confirmed";
  try {
    return (await findUserById(session.keycloakUserId))?.enabled ? "confirmed" : "refused";
  } catch {
    return "unavailable";
  }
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
