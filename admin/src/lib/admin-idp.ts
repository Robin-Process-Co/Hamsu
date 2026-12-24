import { readFileSync } from "fs";

/**
 * Admin Keycloak helpers (separate IdP — D-055). Credentials stay IdP-native (D-116).
 */

export type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  refresh_expires_in?: number;
  token_type: string;
};

function idpBase(): string {
  return (process.env.ADMIN_IDP_URL || "").replace(/\/$/, "");
}

function realm(): string {
  return "hamsu-admin";
}

/** Longest wait for one answer of the identity provider. A silent provider must not hold a page. */
const IDP_TIMEOUT_MS = 10_000;

function idpFetch(url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, { signal: AbortSignal.timeout(IDP_TIMEOUT_MS), ...init });
}

/** The provider itself did not answer usefully; nothing is known about the operator. */
export class IdpUnreachable extends Error {
  constructor() {
    super("ADMIN_IDP_UNAVAILABLE");
  }
}

const IDP_UNAVAILABLE = {
  ok: false,
  code: "IDP_UNAVAILABLE",
  message: "سامانهٔ هویت پاسخ نمی‌دهد. کمی بعد دوباره تلاش کنید.",
} as const;
/** An overloaded or failing provider says nothing about the password. */
const failing = (status: number) => status >= 500 || status === 429;

export function adminIssuer(): string {
  return (
    process.env.ADMIN_OIDC_ISSUER ||
    `${idpBase()}/realms/${realm()}`
  ).replace(/\/$/, "");
}

/**
 * Service clients of this application (D-164). The reader sees accounts and changes nothing; the
 * setup client can change the one Super Admin account and nothing else. Keycloak enforces both
 * limits. The realm administrator is not available here, and there is no fallback to it.
 */
const SERVICE_CLIENTS = {
  reader: { id: "hamsu-admin-idp-reader", secretFile: "ADMIN_IDP_READER_SECRET_FILE" },
  setup: { id: "hamsu-admin-singleton-setup", secretFile: "ADMIN_IDP_SETUP_SECRET_FILE" },
} as const;

async function serviceToken(kind: keyof typeof SERVICE_CLIENTS): Promise<string> {
  const { id, secretFile } = SERVICE_CLIENTS[kind];
  let secret = "";
  try {
    secret = readFileSync(process.env[secretFile] || "", "utf8").trim();
  } catch {
    /* reported below, without the path */
  }
  if (!secret) {
    throw Object.assign(new Error(`Admin IdP client ${id} is not configured`), {
      code: "ADMIN_IDP_CLIENT_UNCONFIGURED",
    });
  }
  const res = await idpFetch(`${idpBase()}/realms/${realm()}/protocol/openid-connect/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: id, client_secret: secret }),
  });
  if (!res.ok) throw new Error(`Admin IdP client ${id} sign-in failed (${res.status})`);
  const json = (await res.json()) as { access_token?: string };
  if (!json.access_token) throw new Error(`Admin IdP client ${id} token missing`);
  return json.access_token;
}

export async function passwordGrant(input: {
  username: string;
  password: string;
  totp?: string;
}): Promise<{ ok: true; tokens: TokenResponse } | { ok: false; code: string; message: string }> {
  const clientId = process.env.ADMIN_OIDC_CLIENT_ID || "hamsu-admin-panel";
  const clientSecret = process.env.ADMIN_OIDC_CLIENT_SECRET || "";
  const body = new URLSearchParams({
    grant_type: "password",
    client_id: clientId,
    client_secret: clientSecret,
    username: input.username,
    password: input.password,
  });
  if (input.totp) body.set("totp", input.totp);

  let res: Response;
  try {
    res = await idpFetch(`${idpBase()}/realms/${realm()}/protocol/openid-connect/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
  } catch {
    return IDP_UNAVAILABLE;
  }
  if (failing(res.status)) return IDP_UNAVAILABLE;
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const desc = String(json.error_description || json.error || "login failed");
    if (/otp|totp|mfa|authenticator/i.test(desc)) {
      return { ok: false, code: "TOTP_REQUIRED", message: desc };
    }
    if (/not fully set up|required action/i.test(desc)) {
      return { ok: false, code: "SETUP_REQUIRED", message: desc };
    }
    return { ok: false, code: "INVALID_CREDENTIALS", message: "Invalid username or password" };
  }
  return { ok: true, tokens: json as unknown as TokenResponse };
}

/**
 * Password-only check against Admin IdP (dedicated direct-grant flow without OTP).
 * Success means the submitted password was accepted by the IdP before any TOTP step.
 * Issued tokens are discarded immediately and must never become an Admin session.
 */
export async function verifyAdminPassword(input: {
  username: string;
  password: string;
}): Promise<{ ok: true } | { ok: false; code: "INVALID_CREDENTIALS" | "IDP_UNAVAILABLE" }> {
  const clientId =
    process.env.ADMIN_OIDC_PASSWORD_CHECK_CLIENT_ID || "hamsu-admin-password-check";
  const clientSecret =
    process.env.ADMIN_OIDC_PASSWORD_CHECK_CLIENT_SECRET ||
    process.env.ADMIN_OIDC_CLIENT_SECRET ||
    "";
  const body = new URLSearchParams({
    grant_type: "password",
    client_id: clientId,
    client_secret: clientSecret,
    username: input.username,
    password: input.password,
  });
  let res: Response;
  try {
    res = await idpFetch(
      `${idpBase()}/realms/${realm()}/protocol/openid-connect/token`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
      },
    );
  } catch {
    return { ok: false, code: "IDP_UNAVAILABLE" };
  }
  const json = (await res.json().catch(() => ({}))) as TokenResponse & {
    error?: string;
    error_description?: string;
  };
  if (failing(res.status)) return { ok: false, code: "IDP_UNAVAILABLE" };
  if (!res.ok) {
    return { ok: false, code: "INVALID_CREDENTIALS" };
  }
  // Discard short-lived tokens from the password-check client immediately.
  if (json.refresh_token) {
    const logoutBody = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: json.refresh_token,
    });
    await idpFetch(`${idpBase()}/realms/${realm()}/protocol/openid-connect/logout`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: logoutBody,
    }).catch(() => undefined);
  }
  return { ok: true };
}

export async function refreshGrant(refreshToken: string): Promise<TokenResponse | null> {
  const clientId = process.env.ADMIN_OIDC_CLIENT_ID || "hamsu-admin-panel";
  const clientSecret = process.env.ADMIN_OIDC_CLIENT_SECRET || "";
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
  });
  const res = await idpFetch(
    `${idpBase()}/realms/${realm()}/protocol/openid-connect/token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    },
  ).catch(() => {
    throw new IdpUnreachable();
  });
  if (res.ok) return (await res.json()) as TokenResponse;
  // Only an answer about this session ends it. An outage, a throttled request or a panel client
  // that is not accepted says nothing about the operator.
  const refusal = (await res.json().catch(() => null)) as { error?: unknown } | null;
  if (res.status === 400 && refusal?.error === "invalid_grant") return null;
  if (failing(res.status)) throw new IdpUnreachable();
  throw new Error("ADMIN_IDP_CLIENT_REFUSED");
}

/** True only when the identity provider confirmed that its session is over. */
export async function logoutRefreshToken(refreshToken: string): Promise<boolean> {
  const clientId = process.env.ADMIN_OIDC_CLIENT_ID || "hamsu-admin-panel";
  const clientSecret = process.env.ADMIN_OIDC_CLIENT_SECRET || "";
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
  });
  const res = await idpFetch(`${idpBase()}/realms/${realm()}/protocol/openid-connect/logout`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(5_000),
  }).catch(() => null);
  return res?.ok === true;
}

/**
 * Enumerate IdP users holding realm role `super_admin`.
 * Fail closed on Admin API errors — never treat transport/auth failures as “zero Super Admins”
 * (that previously allowed a non-SA login to claim an empty Admin DB singleton row).
 */
export async function listSuperAdminUsers(): Promise<Array<{ id: string; username: string }>> {
  const token = await serviceToken("reader");
  const res = await idpFetch(
    `${idpBase()}/admin/realms/${realm()}/roles/super_admin/users`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!res.ok) {
    throw Object.assign(
      new Error(`Admin IdP super_admin role enumeration failed (${res.status})`),
      { code: "IDP_SUPER_ADMIN_LIST_FAILED" },
    );
  }
  const rows = (await res.json()) as Array<{ id: string; username: string }>;
  return rows.map((u) => ({ id: u.id, username: u.username }));
}

export async function findUserByUsername(
  username: string,
): Promise<{ id: string; username: string; requiredActions?: string[] } | null> {
  const token = await serviceToken("reader");
  const res = await idpFetch(
    `${idpBase()}/admin/realms/${realm()}/users?username=${encodeURIComponent(username)}&exact=true`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!res.ok) throw new IdpUnreachable(); // No answer about the account, so not "no such account".
  const rows = (await res.json()) as Array<{
    id: string;
    username: string;
    requiredActions?: string[];
  }>;
  return rows[0] || null;
}

/**
 * Resolve Admin IdP user by id (authoritative enablement / existence check). Null means the
 * account does not exist. Throws when the identity provider gives no such answer: the caller
 * refuses the request, but must not conclude that the account is gone.
 */
export async function findUserById(
  userId: string,
): Promise<{ id: string; username: string; enabled: boolean } | null> {
  const id = String(userId || "").trim();
  if (!id) return null;
  const token = await serviceToken("reader");
  const res = await idpFetch(
    `${idpBase()}/admin/realms/${realm()}/users/${encodeURIComponent(id)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("ADMIN_IDP_UNAVAILABLE");
  const user = (await res.json()) as {
    id?: string;
    username?: string;
    enabled?: boolean;
  };
  if (!user.id) throw new Error("ADMIN_IDP_UNAVAILABLE");
  return {
    id: user.id,
    username: String(user.username || ""),
    enabled: user.enabled !== false,
  };
}

/**
 * Product setup (password change + TOTP) is enforced in the Admin DB (D-130/D-131).
 * Keycloak VERIFY_PROFILE / incomplete user-profile attributes block Resource Owner
 * Password Grant and must be cleared/completed so the restricted Admin setup journey can start.
 */
export async function clearIdpRequiredActions(userId: string): Promise<void> {
  const [reader, token] = await Promise.all([serviceToken("reader"), serviceToken("setup")]);
  const getUser = await idpFetch(`${idpBase()}/admin/realms/${realm()}/users/${userId}`, {
    headers: { Authorization: `Bearer ${reader}` },
  });
  if (!getUser.ok) {
    throw new Error(`Load user for required-actions clear failed (${getUser.status})`);
  }
  const user = (await getUser.json()) as {
    username?: string;
    email?: string;
    firstName?: string;
    lastName?: string;
    enabled?: boolean;
  };
  const username = String(user.username || "hamsuadmin");
  // Minimal representation only — spreading full Admin API user objects breaks Keycloak 26.
  const put = await idpFetch(`${idpBase()}/admin/realms/${realm()}/users/${userId}`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      id: userId,
      username,
      enabled: user.enabled !== false,
      requiredActions: [],
      emailVerified: true,
      email: user.email || `${username}@admin.local`,
      firstName: user.firstName || "Super",
      lastName: user.lastName || "Admin",
    }),
  });
  if (!put.ok) {
    throw new Error(`Clear required actions failed (${put.status})`);
  }
}

export async function resetUserPassword(userId: string, password: string): Promise<void> {
  const token = await serviceToken("setup");
  const res = await idpFetch(
    `${idpBase()}/admin/realms/${realm()}/users/${userId}/reset-password`,
    {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ type: "password", value: password, temporary: false }),
    },
  );
  if (res.status === 400) {
    throw Object.assign(new Error("Password refused by the realm policy"), { code: "PASSWORD_POLICY" });
  }
  if (!res.ok) {
    throw new Error(`Password reset failed (${res.status})`);
  }
}

export async function logoutAllUserSessions(userId: string): Promise<void> {
  const token = await serviceToken("setup");
  const res = await idpFetch(`${idpBase()}/admin/realms/${realm()}/users/${userId}/logout`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Sign-out of all sessions failed (${res.status})`);
}

function isOtpCredentialType(type: string | undefined): boolean {
  const t = String(type || "").toLowerCase();
  return (
    t === "otp" ||
    t === "totp" ||
    t.includes("otp") ||
    t.includes("authenticator")
  );
}

/**
 * Remove all OTP/TOTP credentials for a user. Fail closed if list/delete cannot
 * be confirmed — residual IdP OTP causes step-up challenges during setup (D-131).
 */
export async function deleteOtpCredentials(userId: string): Promise<void> {
  const [reader, token] = await Promise.all([serviceToken("reader"), serviceToken("setup")]);
  const listUrl = `${idpBase()}/admin/realms/${realm()}/users/${userId}/credentials`;
  const res = await idpFetch(listUrl, {
    headers: { Authorization: `Bearer ${reader}` },
  });
  if (!res.ok) {
    throw new Error(`List credentials failed (${res.status})`);
  }
  const creds = (await res.json()) as Array<{ id: string; type: string }>;
  for (const c of creds) {
    if (!isOtpCredentialType(c.type)) continue;
    const del = await idpFetch(
      `${idpBase()}/admin/realms/${realm()}/users/${userId}/credentials/${c.id}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      },
    );
    if (!del.ok && del.status !== 404) {
      throw new Error(`Delete OTP credential failed (${del.status})`);
    }
  }
  const confirm = await idpFetch(listUrl, {
    headers: { Authorization: `Bearer ${reader}` },
  });
  if (!confirm.ok) {
    throw new Error(`Confirm credentials after OTP delete failed (${confirm.status})`);
  }
  const remaining = (await confirm.json()) as Array<{ type?: string }>;
  if (remaining.some((c) => isOtpCredentialType(c.type))) {
    throw new Error("OTP credentials remain after delete");
  }
}

/**
 * Register OTP credential in Admin IdP (Keycloak 26+).
 * Admin REST has no create-credential POST; OTP is provisioned via user PUT
 * credentials import (with secretEncoding BASE32). Fail closed if unconfirmed.
 */
export async function putOtpCredential(userId: string, secret: string): Promise<void> {
  const [reader, token] = await Promise.all([serviceToken("reader"), serviceToken("setup")]);
  await deleteOtpCredentials(userId);

  const credential = {
    type: "otp",
    userLabel: "Hamsu Admin TOTP",
    temporary: false,
    // Keycloak 26 OTPSecretData accepts only { value } — salt/additionalParameters cause 400.
    secretData: JSON.stringify({ value: secret }),
    credentialData: JSON.stringify({
      subType: "totp",
      digits: 6,
      counter: 0,
      period: 30,
      algorithm: "HmacSHA1",
      secretEncoding: "BASE32",
    }),
  };

  const getUser = await idpFetch(`${idpBase()}/admin/realms/${realm()}/users/${userId}`, {
    headers: { Authorization: `Bearer ${reader}` },
  });
  if (!getUser.ok) {
    throw new Error(`OTP registration failed (load user ${getUser.status})`);
  }
  const user = (await getUser.json()) as {
    id?: string;
    username?: string;
    email?: string;
    firstName?: string;
    lastName?: string;
    enabled?: boolean;
  };
  // Minimal representation only — spreading the full Admin API user object
  // (access/userProfileMetadata/etc.) causes Keycloak 26 "Could not update user!".
  const put = await idpFetch(`${idpBase()}/admin/realms/${realm()}/users/${userId}`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      id: userId,
      username: user.username,
      enabled: user.enabled !== false,
      email: user.email || `${user.username || "hamsuadmin"}@admin.local`,
      emailVerified: true,
      firstName: user.firstName || "Super",
      lastName: user.lastName || "Admin",
      requiredActions: [],
      credentials: [credential],
    }),
  });
  if (!put.ok) {
    const detail = await put.text().catch(() => "");
    throw new Error(
      `OTP registration failed (${put.status})${detail ? `: ${detail.slice(0, 180)}` : ""}`,
    );
  }

  const confirm = await idpFetch(
    `${idpBase()}/admin/realms/${realm()}/users/${userId}/credentials`,
    { headers: { Authorization: `Bearer ${reader}` } },
  );
  if (!confirm.ok) {
    throw new Error(`OTP registration unconfirmed (list credentials ${confirm.status})`);
  }
  const creds = (await confirm.json()) as Array<{ type?: string }>;
  if (!creds.some((c) => c.type === "otp")) {
    throw new Error("OTP registration unconfirmed (otp credential missing after PUT)");
  }
}

export function decodeJwtPayload(token: string): Record<string, unknown> {
  const part = token.split(".")[1];
  if (!part) return {};
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<
    string,
    unknown
  >;
}
