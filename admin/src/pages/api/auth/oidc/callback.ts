import type { NextApiRequest, NextApiResponse } from "next";
import { completeOidcAuthorizationLogin } from "../../../../lib/admin-auth-service";
import { ensureAdminSchema } from "../../../../lib/admin-db";
import { decodeJwtPayload } from "../../../../lib/admin-idp";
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

const STATE = "hamsu_oidc_state";
const VERIFIER = "hamsu_oidc_verifier";
const NONCE = "hamsu_oidc_nonce";

function clearOidcCookies(res: NextApiResponse): void {
  const secure = cookieSecureAttr();
  const blank = (name: string) =>
    `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
  const prev = res.getHeader("Set-Cookie");
  const next = [blank(STATE), blank(VERIFIER), blank(NONCE)];
  if (!prev) {
    res.setHeader("Set-Cookie", next);
    return;
  }
  const existing = Array.isArray(prev) ? prev.map(String) : [String(prev)];
  res.setHeader("Set-Cookie", [...existing, ...next]);
}

function redirectKeepCookies(res: NextApiResponse, location: string): void {
  res.statusCode = 302;
  res.setHeader("Location", location);
  res.end();
}

function fail(res: NextApiResponse, code: string): void {
  clearOidcCookies(res);
  clearSessionCookie(res);
  redirectKeepCookies(res, `/login?error=${encodeURIComponent(code)}`);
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
  const expectedState = readCookie(req, STATE) || "";
  const verifier = readCookie(req, VERIFIER) || "";
  const nonce = readCookie(req, NONCE) || "";
  if (!code || !state || state !== expectedState || !verifier) {
    fail(res, "OIDC_STATE");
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
      codeVerifier: verifier,
    });
    if (tokens.id_token) {
      const idPayload = decodeJwtPayload(tokens.id_token);
      if (nonce && idPayload.nonce !== nonce) {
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
    clearOidcCookies(res);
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
