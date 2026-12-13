import type { NextApiRequest, NextApiResponse } from "next";
import { seal } from "../../../../lib/crypto-box";
import { cookieSecureAttr } from "../../../../lib/http";
import {
  createPkcePair,
  fetchOidcDiscovery,
  oidcAuthorizationCodeEnabled,
  randomOidcState,
} from "../../../../lib/oidc-pkce";

const OIDC_COOKIE = "hamsu_oidc_pkce";

/**
 * Start Authorization Code + PKCE against the Admin IdP only.
 * Returns JSON with the authorization URL and sets one sealed PKCE cookie.
 * The browser navigates separately so Set-Cookie is not lost on a cross-origin 302.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return;
  }
  if (!oidcAuthorizationCodeEnabled()) {
    res.status(404).json({ code: "OIDC_FLOW_DISABLED" });
    return;
  }
  const issuer = process.env.ADMIN_OIDC_ISSUER || "";
  const clientId = process.env.ADMIN_OIDC_CLIENT_ID || "hamsu-admin-panel";
  const redirectUri = process.env.ADMIN_OIDC_REDIRECT_URI || "";
  if (!issuer || !redirectUri) {
    res.status(503).json({ code: "OIDC_NOT_CONFIGURED" });
    return;
  }
  try {
    const discovery = await fetchOidcDiscovery(issuer);
    const expected = issuer.replace(/\/$/, "");
    if (discovery.issuer.replace(/\/$/, "") !== expected) {
      res.status(503).json({ code: "OIDC_ISSUER_MISMATCH" });
      return;
    }
    const pkce = createPkcePair();
    const state = randomOidcState();
    const nonce = randomOidcState();
    const secure = cookieSecureAttr();
    const cookieValue = encodeURIComponent(
      seal(JSON.stringify({ state, verifier: pkce.verifier, nonce })),
    );
    res.setHeader(
      "Set-Cookie",
      `${OIDC_COOKIE}=${cookieValue}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${5 * 60}${secure}`,
    );
    const url = new URL(discovery.authorization_endpoint);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("scope", "openid profile email");
    url.searchParams.set("state", state);
    url.searchParams.set("nonce", nonce);
    url.searchParams.set("code_challenge", pkce.challenge);
    url.searchParams.set("code_challenge_method", pkce.method);
    res.status(200).json({ authorizationUrl: url.toString() });
  } catch {
    res.status(503).json({ code: "OIDC_DISCOVERY_FAILED" });
  }
}
