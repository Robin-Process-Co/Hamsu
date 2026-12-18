import { Injectable, UnauthorizedException } from "@nestjs/common";
import { logInfo } from "@hamsu/shared";
import { query } from "../db";
import { KeycloakService } from "../keycloak.service";
import { SessionService } from "../session.service";
import {
  clearCookie,
  csrfCookie,
  oidcBindingCookie,
  OIDC_COOKIE,
  sessionCookie,
  SESSION_COOKIE,
  CSRF_COOKIE,
  readCookie,
} from "./cookies";
import { signSessionCsrf, verifySessionCsrf } from "./csrf";
import { verifyIdToken } from "./id-token";
import { bindingMatches, LoginTransactionService, unavailable } from "./login-transaction.service";
import { consumeOidcState, newTransactionId, saveLoginStart } from "./login-transaction.store";
import { localizedAppPath } from "./app-locale";
import { originAllowed, publicAppUrl, redirectUri } from "./origins";
import { createOidcState, createPkcePair } from "./pkce";

@Injectable()
export class OidcBffService {
  constructor(
    private readonly keycloak: KeycloakService,
    private readonly sessions: SessionService,
    private readonly transactions: LoginTransactionService,
  ) {}

  async start(uiLocales?: string): Promise<{ location: string; cookies: string[] }> {
    if (!this.keycloak.isConfigured() || !publicAppUrl()) throw unavailable();
    try {
      const callback = redirectUri();
      const { verifier, challenge } = createPkcePair();
      const { state, nonce, browserBinding } = createOidcState();
      const transactionId = newTransactionId();
      const uiLocale = uiLocales === "en" ? "en" : "fa";
      await saveLoginStart({
        state,
        transactionId,
        verifier,
        nonce,
        browserBinding,
        redirectUri: callback,
        uiLocale,
      });
      const location = this.keycloak.authorizationUrl({
        redirectUri: callback,
        state,
        nonce,
        codeChallenge: challenge,
        loginTransactionId: transactionId,
        uiLocale,
      });
      return { location, cookies: [oidcBindingCookie(browserBinding)] };
    } catch (err) {
      if (err instanceof UnauthorizedException) throw err;
      logInfo("identity-service", "oidc_start_failed", {
        name: err instanceof Error ? err.name : "Error",
      });
      throw unavailable();
    }
  }

  async callback(input: {
    code?: string;
    state?: string;
    cookieHeader?: string;
  }): Promise<{ location: string; cookies: string[] }> {
    const app = publicAppUrl();
    const fail = (reason: string, uiLocale?: "fa" | "en") => ({
      location: localizedAppPath(app, uiLocale, `/auth/login?error=${reason}`),
      cookies: [clearCookie(OIDC_COOKIE)],
    });
    if (!app || !input.code || !input.state) return fail("state");
    let record;
    try {
      record = await consumeOidcState(input.state);
    } catch {
      return fail("unavailable");
    }
    if (!record) return fail("state");
    const uiLocale = record.uiLocale === "en" ? "en" : "fa";
    const binding = readCookie(input.cookieHeader, OIDC_COOKIE);
    if (!bindingMatches(binding, record.browserBindingHash)) return fail("state", uiLocale);
    try {
      const tokens = await this.keycloak.exchangeAuthorizationCode({
        code: input.code,
        redirectUri: record.redirectUri,
        codeVerifier: record.verifier,
      });
      const identity = await verifyIdToken({
        idToken: tokens.idToken,
        jwksUrl: this.keycloak.jwksUrl(),
        issuer: this.keycloak.issuer(),
        audience: this.keycloak.oidcClientId(),
        nonce: record.nonce,
        nowEpochSeconds: Math.floor(Date.now() / 1000),
      });
      const userAccountId = await this.transactions.assertVerified(
        record.transactionId,
        identity.email,
        identity.subject,
      );
      const session = await this.sessions.createSession(userAccountId, identity.subject);
      await this.sessions.storeTokens(session.sessionId, {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresIn: tokens.expiresIn,
      });
      const maxAge = Math.max(
        0,
        Math.floor((session.absoluteExpiresAt.getTime() - Date.now()) / 1000),
      );
      const csrf = signSessionCsrf(
        session.sessionId,
        Math.floor(session.absoluteExpiresAt.getTime() / 1000),
      );
      return {
        location: localizedAppPath(app, uiLocale, "/dashboard"),
        cookies: [
          clearCookie(OIDC_COOKIE),
          sessionCookie(session.sessionId, maxAge),
          csrfCookie(csrf, maxAge),
        ],
      };
    } catch {
      try {
        await consumeOidcState(input.state);
      } catch {
        /* the state is already consumed */
      }
      return fail("rejected", uiLocale);
    }
  }

  async currentSession(cookieHeader: string | undefined, activity: boolean): Promise<{
    userAccountId: string;
    registrationLifecycle: string;
    email: string;
    csrfToken: string;
    absoluteExpiresAt: string;
  }> {
    const session = await this.requireSession(cookieHeader);
    if (activity) await this.sessions.recordActivity(session.sessionId);
    const { rows } = await query<{ email: string; registration_lifecycle: string }>(
      `SELECT email, registration_lifecycle FROM user_account WHERE user_account_id = $1`,
      [session.userAccountId],
    );
    if (!rows[0]) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Session invalid" });
    }
    return {
      userAccountId: session.userAccountId,
      registrationLifecycle: rows[0].registration_lifecycle,
      email: rows[0].email,
      csrfToken: signSessionCsrf(
        session.sessionId,
        Math.floor(session.absoluteExpiresAt.getTime() / 1000),
      ),
      absoluteExpiresAt: session.absoluteExpiresAt.toISOString(),
    };
  }

  async refresh(input: {
    cookieHeader?: string;
    csrfHeader?: string;
    origin?: string;
    referer?: string;
  }): Promise<{ refreshed: boolean }> {
    this.assertMutation(input);
    const session = await this.requireSession(input.cookieHeader);
    return this.sessions.refreshTokens(session.sessionId, (refreshToken) =>
      this.keycloak.refreshUserTokens(refreshToken),
    );
  }

  async logout(input: {
    cookieHeader?: string;
    csrfHeader?: string;
    origin?: string;
    referer?: string;
  }): Promise<string[]> {
    this.assertMutation(input);
    const sessionId = readCookie(input.cookieHeader, SESSION_COOKIE);
    if (sessionId) {
      const refreshToken = await this.sessions.readRefreshToken(sessionId);
      if (refreshToken) {
        try {
          await this.keycloak.revokeRefreshToken(refreshToken);
        } catch {
          /* Local revocation still proceeds when the provider is unreachable. */
        }
      }
      await this.sessions.revokeOne(sessionId, "logout");
    }
    return [clearCookie(SESSION_COOKIE), clearCookie(CSRF_COOKIE), clearCookie(OIDC_COOKIE)];
  }

  private assertMutation(input: {
    cookieHeader?: string;
    csrfHeader?: string;
    origin?: string;
    referer?: string;
  }): void {
    if (!originAllowed(input.origin, input.referer)) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Origin rejected" });
    }
    const sessionId = readCookie(input.cookieHeader, SESSION_COOKIE);
    const header = input.csrfHeader;
    const cookie = readCookie(input.cookieHeader, CSRF_COOKIE);
    if (!sessionId || !header || !cookie || header !== cookie) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Session invalid" });
    }
    if (!verifySessionCsrf(header, sessionId, Math.floor(Date.now() / 1000))) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Session invalid" });
    }
  }

  private async requireSession(cookieHeader: string | undefined) {
    const sessionId = readCookie(cookieHeader, SESSION_COOKIE);
    if (!sessionId) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Session required" });
    }
    try {
      const session = await this.sessions.readSession(sessionId);
      if (!session) {
        throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Session invalid" });
      }
      return session;
    } catch (err) {
      if (err instanceof UnauthorizedException) throw err;
      throw unavailable();
    }
  }
}
