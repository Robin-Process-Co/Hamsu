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

function setOidcCookie(
  res: NextApiResponse,
  values: { state: string; verifier: string; nonce: string },
): void {
  const secure = cookieSecureAttr();
  const value = encodeURIComponent(seal(JSON.stringify(values)));
  // One cookie only — multiple Set-Cookie values are unreliable through Next redirects.
  res.setHeader(
    "Set-Cookie",
    `${OIDC_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${5 * 60}${secure}`,
  );
}

/**
 * Start Authorization Code + PKCE against the Admin IdP only.
 * Disabled unless ADMIN_OIDC_FLOW=authorization_code_pkce, so the Keycloak
 * password-grant login remains the default.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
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
    setOidcCookie(res, { state, verifier: pkce.verifier, nonce });
    const url = new URL(discovery.authorization_endpoint);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("scope", "openid profile email");
    url.searchParams.set("state", state);
    url.searchParams.set("nonce", nonce);
    url.searchParams.set("code_challenge", pkce.challenge);
    url.searchParams.set("code_challenge_method", pkce.method);
    // Set Location manually. Next.js res.redirect() can replace Set-Cookie.
    res.statusCode = 302;
    res.setHeader("Location", url.toString());
    res.end();
  } catch {
    res.status(503).json({ code: "OIDC_DISCOVERY_FAILED" });
  }
}
