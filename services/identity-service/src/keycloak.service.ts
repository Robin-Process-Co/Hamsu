import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import { logInfo } from "@hamsu/shared";
import {
  ensureLoginFlow,
  ensureRealmSettings,
  forgetFailedSignIns,
  LOGIN_FLOW_ALIAS,
  LoginFlowProvisioningError,
  type KeycloakUserApi,
} from "./keycloak-login-flow";

export type KeycloakTokenBundle = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  refreshExpiresIn: number;
  tokenType: string;
  idToken: string;
  /** Keycloak user id (sub) when known. */
  keycloakSubject?: string;
};

type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  id_token?: string;
  expires_in?: number;
  refresh_expires_in?: number;
  token_type?: string;
  error?: string;
  error_description?: string;
};

/**
 * Main-plane Keycloak Admin + token helpers (architecture.md IdP; D-126 lifetimes via realm).
 * Never logs passwords, OTPs, or raw tokens.
 */
@Injectable()
export class KeycloakService {
  private readonly baseUrl = (process.env.KEYCLOAK_BASE_URL || "").replace(/\/$/, "");
  private readonly realm = process.env.KEYCLOAK_REALM || "hamsu-main";
  private readonly clientId = process.env.KEYCLOAK_CLIENT_ID || "identity-service";
  private readonly clientSecret = process.env.KEYCLOAK_CLIENT_SECRET || "";

  /** True when Keycloak env is present enough to attempt IdP calls. */
  isConfigured(): boolean {
    return Boolean(this.baseUrl && this.clientSecret);
  }

  private tokenUrl(): string {
    return `${this.baseUrl}/realms/${this.realm}/protocol/openid-connect/token`;
  }

  private adminUsersUrl(): string {
    return `${this.baseUrl}/admin/realms/${this.realm}/users`;
  }

  private assertConfigured(): void {
    if (!this.isConfigured()) {
      throw new ServiceUnavailableException({
        code: "AUTH_SERVICE_UNAVAILABLE",
        message: "Identity provider is not configured",
      });
    }
  }

  /**
   * Access token for Admin API.
   * Prefers master `admin-cli` password grant (ops admin from Compose secrets) so user
   * provisioning works without pre-assigned service-account realm roles; falls back to
   * identity-service client_credentials when admin env is unset.
   */
  async getServiceAccessToken(): Promise<string> {
    this.assertConfigured();
    const adminUser = process.env.KEYCLOAK_ADMIN || process.env.KEYCLOAK_ADMIN_USER;
    const adminPassword = process.env.KEYCLOAK_ADMIN_PASSWORD;
    if (adminUser && adminPassword) {
      const masterTokenUrl = `${this.baseUrl}/realms/master/protocol/openid-connect/token`;
      const body = new URLSearchParams({
        grant_type: "password",
        client_id: "admin-cli",
        username: adminUser,
        password: adminPassword,
      });
      const res = await fetch(masterTokenUrl, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
      });
      const json = (await res.json().catch(() => ({}))) as TokenResponse;
      if (res.ok && json.access_token) {
        return json.access_token;
      }
      logInfo("identity-service", "keycloak_admin_cli_failed", { status: res.status });
    }

    const body = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: this.clientId,
      client_secret: this.clientSecret,
    });
    const res = await fetch(this.tokenUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const json = (await res.json().catch(() => ({}))) as TokenResponse;
    if (!res.ok || !json.access_token) {
      logInfo("identity-service", "keycloak_client_credentials_failed", {
        status: res.status,
      });
      throw new ServiceUnavailableException({
        code: "AUTH_SERVICE_UNAVAILABLE",
        message: "Identity provider unavailable",
      });
    }
    return json.access_token;
  }

  /**
   * Ensures a Keycloak user exists for the email, sets password, returns subject id.
   * Password is sent only to Keycloak over TLS — never logged (data-models.md §2.1).
   */
  async provisionUser(input: {
    email: string;
    password: string;
    firstName?: string | null;
    lastName?: string | null;
    userAccountId: string;
  }): Promise<string> {
    this.assertConfigured();
    const adminToken = await this.getServiceAccessToken();
    const existing = await this.findUserIdByEmail(input.email, adminToken);
    let userId = existing;
    if (!userId) {
      const createRes = await fetch(this.adminUsersUrl(), {
        method: "POST",
        headers: {
          Authorization: `Bearer ${adminToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          username: input.email,
          email: input.email,
          enabled: true,
          emailVerified: true,
          firstName: input.firstName ?? undefined,
          lastName: input.lastName ?? undefined,
          attributes: {
            user_account_id: [input.userAccountId],
          },
        }),
      });
      if (createRes.status !== 201 && createRes.status !== 204) {
        logInfo("identity-service", "keycloak_user_create_failed", {
          status: createRes.status,
        });
        throw new ServiceUnavailableException({
          code: "AUTH_SERVICE_UNAVAILABLE",
          message: "Identity provider user provisioning failed",
        });
      }
      const location = createRes.headers.get("location") || "";
      userId = location.split("/").pop() || (await this.findUserIdByEmail(input.email, adminToken));
    }
    if (!userId) {
      throw new ServiceUnavailableException({
        code: "AUTH_SERVICE_UNAVAILABLE",
        message: "Identity provider user id missing",
      });
    }
    await this.setUserPassword(userId, input.password, adminToken);
    return userId;
  }

  private async findUserIdByEmail(email: string, adminToken: string): Promise<string | null> {
    const url = `${this.adminUsersUrl()}?email=${encodeURIComponent(email)}&exact=true`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    if (!res.ok) return null;
    const users = (await res.json()) as Array<{ id?: string }>;
    return users[0]?.id ?? null;
  }

  private async setUserPassword(
    userId: string,
    password: string,
    adminToken: string,
  ): Promise<void> {
    const res = await fetch(`${this.adminUsersUrl()}/${userId}/reset-password`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${adminToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        type: "password",
        value: password,
        temporary: false,
      }),
    });
    if (!res.ok) {
      logInfo("identity-service", "keycloak_set_password_failed", { status: res.status });
      throw new ServiceUnavailableException({
        code: "AUTH_SERVICE_UNAVAILABLE",
        message: "Identity provider credential update failed",
      });
    }
  }

  /**
   * Issues user tokens right after identity-service itself set the user's password (registration
   * and registration continuation), using that password once.
   *
   * Legacy Token Exchange V1 with `requested_subject` is not used: it needs Keycloak impersonation,
   * which D-134 forbids, and on Keycloak 26 it failed with a server error before this fallback ran.
   * Without a password there is no conforming way to mint tokens here, so the call fails closed;
   * ordinary sign-in uses the Authorization Code flow instead.
   * Realm lifetimes enforce D-126 (15m access / refresh ≤12h / idle 30m).
   */
  async issueUserTokens(input: {
    keycloakSubject: string;
    email: string;
    password?: string;
  }): Promise<KeycloakTokenBundle> {
    this.assertConfigured();
    if (!input.password) {
      logInfo("identity-service", "keycloak_token_issuance_unavailable", { reason: "no_password_path" });
      throw new ServiceUnavailableException({
        code: "AUTH_SERVICE_UNAVAILABLE",
        message: "Identity provider token issuance failed",
      });
    }
    const bundle = await this.passwordGrant(input.email, input.password);
    return { ...bundle, keycloakSubject: input.keycloakSubject };
  }

  private async passwordGrant(email: string, password: string): Promise<KeycloakTokenBundle> {
    const body = new URLSearchParams({
      grant_type: "password",
      client_id: this.clientId,
      client_secret: this.clientSecret,
      username: email,
      password,
      scope: "openid",
    });
    const res = await fetch(this.tokenUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const json = (await res.json().catch(() => ({}))) as TokenResponse;
    if (!res.ok || !json.access_token || !json.refresh_token) {
      logInfo("identity-service", "keycloak_password_grant_failed", { status: res.status });
      throw new ServiceUnavailableException({
        code: "AUTH_SERVICE_UNAVAILABLE",
        message: "Identity provider token issuance failed",
      });
    }
    return this.toBundle(json);
  }

  private toBundle(json: TokenResponse, keycloakSubject?: string): KeycloakTokenBundle {
    return {
      accessToken: json.access_token!,
      refreshToken: json.refresh_token!,
      expiresIn: json.expires_in ?? 900,
      refreshExpiresIn: json.refresh_expires_in ?? 43200,
      tokenType: json.token_type ?? "Bearer",
      idToken: json.id_token ?? "",
      keycloakSubject,
    };
  }

  oidcClientId(): string {
    return this.clientId;
  }

  issuer(): string {
    return (process.env.KEYCLOAK_ISSUER || `${this.baseUrl}/realms/${this.realm}`).replace(/\/$/, "");
  }

  jwksUrl(): string {
    return `${this.baseUrl}/realms/${this.realm}/protocol/openid-connect/certs`;
  }

  async revokeRefreshToken(refreshToken: string): Promise<void> {
    if (!this.isConfigured() || !refreshToken) return;
    const body = new URLSearchParams({
      client_id: this.clientId,
      client_secret: this.clientSecret,
      token: refreshToken,
      token_type_hint: "refresh_token",
    });
    const res = await fetch(
      `${this.baseUrl}/realms/${this.realm}/protocol/openid-connect/revoke`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
      },
    );
    if (!res.ok) {
      logInfo("identity-service", "keycloak_revoke_failed", { status: res.status });
    }
  }

  authorizationUrl(input: {
    redirectUri: string;
    state: string;
    nonce: string;
    codeChallenge: string;
    loginTransactionId: string;
    uiLocale?: "fa" | "en";
  }): string {
    const locale = input.uiLocale === "en" ? "en" : "fa";
    const params = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: input.redirectUri,
      response_type: "code",
      scope: "openid email",
      state: input.state,
      nonce: input.nonce,
      code_challenge: input.codeChallenge,
      code_challenge_method: "S256",
      prompt: "login",
      login_transaction: input.loginTransactionId,
      ui_locales: locale,
      kc_locale: locale,
    });
    const publicBase = (process.env.KEYCLOAK_PUBLIC_BASE_URL || this.baseUrl).replace(/\/$/, "");
    return `${publicBase}/realms/${this.realm}/protocol/openid-connect/auth?${params.toString()}`;
  }

  async exchangeAuthorizationCode(input: {
    code: string;
    redirectUri: string;
    codeVerifier: string;
  }): Promise<KeycloakTokenBundle> {
    this.assertConfigured();
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      client_id: this.clientId,
      client_secret: this.clientSecret,
      code: input.code,
      redirect_uri: input.redirectUri,
      code_verifier: input.codeVerifier,
    });
    const json = await this.postToken(body, "keycloak_code_exchange_failed");
    if (!json.id_token) {
      throw new ServiceUnavailableException({
        code: "AUTH_SERVICE_UNAVAILABLE",
        message: "Identity provider token issuance failed",
      });
    }
    return this.toBundle(json);
  }

  async refreshUserTokens(refreshToken: string): Promise<KeycloakTokenBundle> {
    this.assertConfigured();
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      client_id: this.clientId,
      client_secret: this.clientSecret,
      refresh_token: refreshToken,
    });
    const res = await fetch(this.tokenUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const json = (await res.json().catch(() => ({}))) as TokenResponse;
    if (res.ok && json.access_token && json.refresh_token) return this.toBundle(json);
    logInfo("identity-service", "keycloak_refresh_failed", { status: res.status });
    if (res.status === 400) throw new Error("refresh_rejected");
    throw new ServiceUnavailableException({
      code: "AUTH_SERVICE_UNAVAILABLE",
      message: "Identity provider token issuance failed",
    });
  }

  private adminApi(headers: Record<string, string>): KeycloakUserApi {
    const base = `${this.baseUrl}/admin/realms/${this.realm}`;
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await fetch(`${base}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text().catch(() => "");
      let parsed: unknown = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = null;
      }
      return { ok: res.ok, status: res.status, body: parsed };
    };
    return {
      get: (path) => call("GET", path),
      post: (path, body) => call("POST", path, body),
      put: (path, body) => call("PUT", path, body),
      delete: (path) => call("DELETE", path),
    };
  }

  /**
   * Converges the main confidential client onto the Hamsu sign-in flow in a single startup:
   * realm settings ({@link ensureRealmSettings}), flow, executions and order ({@link ensureLoginFlow}), then the client binding,
   * redirect URI, web origin, PKCE S256 and post-logout URI. Safe to run on every start.
   */
  async configureOrdinaryLogin(redirect: string, appOrigin: string): Promise<void> {
    if (process.env.KEYCLOAK_CONFIGURE_LOGIN_FLOW !== "true") return;
    const token = await this.getServiceAccessToken();
    const auth = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
    const admin = this.adminApi(auth);
    let flowId: string;
    try {
      await ensureRealmSettings(admin);
      flowId = await ensureLoginFlow(admin);
    } catch (err) {
      logInfo("identity-service", "keycloak_login_flow_provisioning_failed", {
        step: err instanceof LoginFlowProvisioningError ? err.step : "unknown",
        status: err instanceof LoginFlowProvisioningError ? (err.status ?? null) : null,
      });
      throw err;
    }
    const clientsRes = await fetch(
      `${this.baseUrl}/admin/realms/${this.realm}/clients?clientId=${encodeURIComponent(this.clientId)}`,
      { headers: auth },
    );
    const clients = (await clientsRes.json().catch(() => [])) as Array<Record<string, unknown>>;
    const client = clients[0];
    if (!clientsRes.ok || !client?.id) {
      logInfo("identity-service", "keycloak_login_client_missing", { status: clientsRes.status });
      throw new Error("login_client_missing");
    }
    const clientWithoutSecret = { ...client };
    delete clientWithoutSecret.secret;
    const updated = await fetch(`${this.baseUrl}/admin/realms/${this.realm}/clients/${client.id}`, {
      method: "PUT",
      headers: auth,
      body: JSON.stringify({
        ...clientWithoutSecret,
        standardFlowEnabled: true,
        redirectUris: [redirect],
        webOrigins: [appOrigin],
        rootUrl: appOrigin,
        baseUrl: appOrigin,
        attributes: {
          ...(client.attributes as Record<string, string> | undefined),
          "pkce.code.challenge.method": "S256",
          "post.logout.redirect.uris": `${appOrigin}/auth/login`,
        },
        authenticationFlowBindingOverrides: {
          ...((client.authenticationFlowBindingOverrides as Record<string, string> | undefined) ||
            {}),
          browser: flowId,
        },
      }),
    });
    if (!updated.ok) {
      logInfo("identity-service", "keycloak_login_client_update_failed", { status: updated.status });
      throw new Error("login_client_update_failed");
    }
    logInfo("identity-service", "keycloak_login_flow_configured", { flow: LOGIN_FLOW_ALIAS });
  }

  async replaceLoginPassword(userId: string, password: string): Promise<void> {
    this.assertConfigured();
    const adminToken = await this.getServiceAccessToken();
    await this.setUserPassword(userId, password, adminToken);
    const forgotten = await forgetFailedSignIns(this.adminApi({ Authorization: `Bearer ${adminToken}` }), userId).catch(() => false);
    if (!forgotten) logInfo("identity-service", "keycloak_forget_failed_sign_ins_failed", {});
    await fetch(`${this.adminUsersUrl()}/${userId}/logout`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
    });
  }

  private async postToken(body: URLSearchParams, logEvent: string): Promise<TokenResponse> {
    const res = await fetch(this.tokenUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const json = (await res.json().catch(() => ({}))) as TokenResponse;
    if (!res.ok || !json.access_token || !json.refresh_token) {
      logInfo("identity-service", logEvent, { status: res.status });
      throw new ServiceUnavailableException({
        code: "AUTH_SERVICE_UNAVAILABLE",
        message: "Identity provider token issuance failed",
      });
    }
    return json;
  }
}
