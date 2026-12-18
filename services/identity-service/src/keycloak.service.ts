import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import { logInfo } from "@hamsu/shared";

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
   * Issues user tokens after registration/login gates succeed.
   * Prefer token-exchange (no password re-entry); fall back to password grant when password is provided.
   * Realm lifetimes enforce D-126 (15m access / refresh ≤12h / idle 30m).
   */
  async issueUserTokens(input: {
    keycloakSubject: string;
    email: string;
    password?: string;
  }): Promise<KeycloakTokenBundle> {
    this.assertConfigured();
    try {
      return await this.tokenExchange(input.keycloakSubject);
    } catch {
      if (input.password) {
        return this.passwordGrant(input.email, input.password);
      }
      throw new ServiceUnavailableException({
        code: "AUTH_SERVICE_UNAVAILABLE",
        message: "Identity provider token issuance failed",
      });
    }
  }

  private async tokenExchange(keycloakSubject: string): Promise<KeycloakTokenBundle> {
    const body = new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
      client_id: this.clientId,
      client_secret: this.clientSecret,
      requested_subject: keycloakSubject,
      requested_token_type: "urn:ietf:params:oauth:token-type:refresh_token",
      audience: process.env.KEYCLOAK_PWA_CLIENT_ID || "hamsu-pwa",
    });
    const res = await fetch(this.tokenUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const json = (await res.json().catch(() => ({}))) as TokenResponse;
    if (!res.ok || !json.access_token || !json.refresh_token) {
      logInfo("identity-service", "keycloak_token_exchange_failed", { status: res.status });
      throw new Error("token_exchange_failed");
    }
    return this.toBundle(json, keycloakSubject);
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

  async configureOrdinaryLogin(redirect: string, appOrigin: string): Promise<void> {
    if (process.env.KEYCLOAK_CONFIGURE_LOGIN_FLOW !== "true") return;
    const token = await this.getServiceAccessToken();
    const auth = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
    const flowAlias = "hamsu-main-browser";
    const flows = await fetch(`${this.baseUrl}/admin/realms/${this.realm}/authentication/flows`, {
      headers: auth,
    });
    const flowRows = (await flows.json().catch(() => [])) as Array<{ id?: string; alias?: string }>;
    if (!flowRows.some((row) => row.alias === flowAlias)) {
      await fetch(`${this.baseUrl}/admin/realms/${this.realm}/authentication/flows`, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({
          alias: flowAlias,
          description: "Password then Hamsu OTP",
          providerId: "basic-flow",
          topLevel: true,
          builtIn: false,
        }),
      });
      for (const provider of ["auth-username-password-form", "hamsu-login-otp"]) {
        await fetch(
          `${this.baseUrl}/admin/realms/${this.realm}/authentication/flows/${flowAlias}/executions/execution`,
          {
            method: "POST",
            headers: auth,
            body: JSON.stringify({ provider }),
          },
        );
      }
    }
    const executionsRes = await fetch(
      `${this.baseUrl}/admin/realms/${this.realm}/authentication/flows/${flowAlias}/executions`,
      { headers: auth },
    );
    const executions = (await executionsRes.json().catch(() => [])) as Array<Record<string, unknown>>;
    for (const execution of executions) {
      if (
        execution.providerId === "auth-username-password-form" ||
        execution.providerId === "hamsu-login-otp"
      ) {
        await fetch(
          `${this.baseUrl}/admin/realms/${this.realm}/authentication/flows/${flowAlias}/executions`,
          {
            method: "PUT",
            headers: auth,
            body: JSON.stringify({ ...execution, requirement: "REQUIRED" }),
          },
        );
      }
    }
    const clientsRes = await fetch(
      `${this.baseUrl}/admin/realms/${this.realm}/clients?clientId=${encodeURIComponent(this.clientId)}`,
      { headers: auth },
    );
    const clients = (await clientsRes.json().catch(() => [])) as Array<Record<string, unknown>>;
    const client = clients[0];
    const flowId = flowRows.find((row) => row.alias === flowAlias)?.id;
    if (client?.id && flowId) {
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
        return;
      }
    }
    const realmRes = await fetch(`${this.baseUrl}/admin/realms/${this.realm}`, { headers: auth });
    if (realmRes.ok) {
      const realm = (await realmRes.json()) as Record<string, unknown>;
      await fetch(`${this.baseUrl}/admin/realms/${this.realm}`, {
        method: "PUT",
        headers: auth,
        body: JSON.stringify({ ...realm, loginTheme: "hamsu" }),
      });
    }
    logInfo("identity-service", "keycloak_login_flow_configured", { flow: flowAlias });
  }

  async replaceLoginPassword(userId: string, password: string): Promise<void> {
    this.assertConfigured();
    const adminToken = await this.getServiceAccessToken();
    await this.setUserPassword(userId, password, adminToken);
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
