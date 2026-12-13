import type { NextApiRequest, NextApiResponse } from "next";
import { completeOidcAuthorizationLogin } from "../../../../lib/admin-auth-service";
import { ensureAdminSchema } from "../../../../lib/admin-db";
import { decodeJwtPayload } from "../../../../lib/admin-idp";
import { openSealed } from "../../../../lib/crypto-box";
import {
  clearSessionCookie,
  clientIp,
  cookieSecureAttr,
  readCookie,
  setSessionCookie,
} from "../../../../lib/http";
import {
  exchangeAuthorizationCode,
  fetchOidcDiscovery,
  oidcAuthorizationCodeEnabled,
} from "../../../../lib/oidc-pkce";

const OIDC_COOKIE = "hamsu_oidc_pkce";

function clearOidcCookie(res: NextApiResponse): void {
  const secure = cookieSecureAttr();
  const blank = `${OIDC_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
  const prev = res.getHeader("Set-Cookie");
  if (!prev) {
    res.setHeader("Set-Cookie", blank);
    return;
  }
  const existing = Array.isArray(prev) ? prev.map(String) : [String(prev)];
  res.setHeader("Set-Cookie", [...existing, blank]);
}

function redirectKeepCookies(res: NextApiResponse, location: string): void {
  res.statusCode = 302;
  res.setHeader("Location", location);
  res.end();
}

function fail(res: NextApiResponse, code: string): void {
  clearOidcCookie(res);
  clearSessionCookie(res);
  redirectKeepCookies(res, `/login?error=${encodeURIComponent(code)}`);
}

function readPkceCookie(req: NextApiRequest): {
  state: string;
  verifier: string;
  nonce: string;
} | null {
  const raw = readCookie(req, OIDC_COOKIE);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(openSealed(raw)) as {
      state?: string;
      verifier?: string;
      nonce?: string;
    };
    if (!parsed.state || !parsed.verifier || !parsed.nonce) return null;
    return {
      state: parsed.state,
      verifier: parsed.verifier,
      nonce: parsed.nonce,
    };
  } catch {
    return null;
  }
}

/** Authorization Code + PKCE callback. Tokens stay server-side. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return;
  }
  if (!oidcAuthorizationCodeEnabled()) {
    res.status(404).json({ code: "OIDC_FLOW_DISABLED" });
    return;
  }
  const code = String(req.query.code || "");
  const state = String(req.query.state || "");
  const pkce = readPkceCookie(req);
  if (!code || !state) {
    fail(res, "OIDC_STATE");
    return;
  }
  if (!pkce) {
    fail(res, "OIDC_COOKIE_MISSING");
    return;
  }
  if (state !== pkce.state) {
    fail(res, "OIDC_STATE_MISMATCH");
    return;
  }
  const issuer = process.env.ADMIN_OIDC_ISSUER || "";
  const clientId = process.env.ADMIN_OIDC_CLIENT_ID || "hamsu-admin-panel";
  const redirectUri = process.env.ADMIN_OIDC_REDIRECT_URI || "";
  try {
    await ensureAdminSchema();
    const discovery = await fetchOidcDiscovery(issuer);
    const tokens = await exchangeAuthorizationCode({
      tokenEndpoint: discovery.token_endpoint,
      clientId,
      redirectUri,
      code,
      codeVerifier: pkce.verifier,
    });
    if (tokens.id_token) {
      const idPayload = decodeJwtPayload(tokens.id_token);
      if (pkce.nonce && idPayload.nonce !== pkce.nonce) {
        fail(res, "OIDC_NONCE");
        return;
      }
    }
    const result = await completeOidcAuthorizationLogin({
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      idToken: tokens.id_token,
      ipAddress: clientIp(req) || undefined,
    });
    clearOidcCookie(res);
    if (!result.ok) {
      clearSessionCookie(res);
      redirectKeepCookies(res, `/login?error=${encodeURIComponent(result.code)}`);
      return;
    }
    if (!("sessionId" in result)) {
      clearSessionCookie(res);
      redirectKeepCookies(res, "/login?error=OIDC_SESSION");
      return;
    }
    setSessionCookie(res, result.sessionId);
    const next =
      result.state === "setup_password"
        ? "/setup/password"
        : result.state === "setup_totp"
          ? "/setup/totp"
          : "/";
    redirectKeepCookies(res, next);
  } catch {
    fail(res, "OIDC_CALLBACK");
  }
}
