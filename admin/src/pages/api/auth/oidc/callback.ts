import type { NextApiRequest, NextApiResponse } from "next";
import { completeOidcAuthorizationLogin } from "../../../../lib/admin-auth-service";
import { ensureAdminSchema, query } from "../../../../lib/admin-db";
import { decodeJwtPayload } from "../../../../lib/admin-idp";
import {
  clearSessionCookie,
  clientIp,
  setSessionCookie,
} from "../../../../lib/http";
import {
  exchangeAuthorizationCode,
  fetchOidcDiscovery,
  oidcAuthorizationCodeEnabled,
} from "../../../../lib/oidc-pkce";

/** Preserve any Set-Cookie already written (session cookie on success). */
function redirect(res: NextApiResponse, location: string): void {
  res.statusCode = 302;
  res.setHeader("Location", location);
  res.end();
}

function fail(res: NextApiResponse, code: string): void {
  clearSessionCookie(res);
  redirect(res, `/login?error=${encodeURIComponent(code)}`);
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
  const idpError = String(req.query.error || "");
  if (idpError) {
    const detail = String(req.query.error_description || "")
      .replace(/[^a-zA-Z0-9 _.-]/g, "")
      .slice(0, 80);
    fail(
      res,
      detail
        ? `OIDC_IDP_${idpError}:${detail}`.slice(0, 120)
        : `OIDC_IDP_${idpError}`.slice(0, 64),
    );
    return;
  }
  const code = String(req.query.code || "");
  const state = String(req.query.state || "");
  if (!code || !state) {
    fail(res, "OIDC_STATE");
    return;
  }
  const issuer = process.env.ADMIN_OIDC_ISSUER || "";
  const clientId = process.env.ADMIN_OIDC_CLIENT_ID || "hamsu-admin-panel";
  const redirectUri = process.env.ADMIN_OIDC_REDIRECT_URI || "";
  try {
    await ensureAdminSchema();
    const { rows } = await query<{
      code_verifier: string;
      nonce: string;
      expires_at: Date;
      consumed_at: Date | null;
    }>(
      `SELECT code_verifier, nonce, expires_at, consumed_at
       FROM admin_oidc_pkce WHERE state = $1`,
      [state],
    );
    const pkce = rows[0];
    if (!pkce) {
      fail(res, "OIDC_STATE_UNKNOWN");
      return;
    }
    if (pkce.consumed_at) {
      fail(res, "OIDC_STATE_REUSED");
      return;
    }
    if (new Date(pkce.expires_at).getTime() <= Date.now()) {
      fail(res, "OIDC_STATE_EXPIRED");
      return;
    }
    await query(
      `UPDATE admin_oidc_pkce SET consumed_at = NOW()
       WHERE state = $1 AND consumed_at IS NULL`,
      [state],
    );
    const discovery = await fetchOidcDiscovery(issuer);
    const tokens = await exchangeAuthorizationCode({
      tokenEndpoint: discovery.token_endpoint,
      clientId,
      redirectUri,
      code,
      codeVerifier: pkce.code_verifier,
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
    if (!result.ok) {
      fail(res, result.code);
      return;
    }
    if (!("sessionId" in result)) {
      fail(res, "OIDC_SESSION");
      return;
    }
    setSessionCookie(res, result.sessionId);
    const next =
      result.state === "setup_password"
        ? "/setup/password"
        : result.state === "setup_totp"
          ? "/setup/totp"
          : "/";
    redirect(res, next);
  } catch {
    fail(res, "OIDC_CALLBACK");
  }
}
