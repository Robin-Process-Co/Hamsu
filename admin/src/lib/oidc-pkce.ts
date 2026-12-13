import { createHash, randomBytes } from "crypto";

/** Opt-in Admin login. Default remains the Keycloak password grant. */
export function oidcAuthorizationCodeEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env.ADMIN_OIDC_FLOW === "authorization_code_pkce";
}

export type PkcePair = {
  verifier: string;
  challenge: string;
  method: "S256";
};

/** RFC 7636 S256. Verifier stays in an HttpOnly cookie, never in the query string. */
export function createPkcePair(): PkcePair {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge, method: "S256" };
}

export function randomOidcState(): string {
  return randomBytes(24).toString("base64url");
}

export type OidcDiscovery = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
};

export async function fetchOidcDiscovery(issuer: string): Promise<OidcDiscovery> {
  const base = issuer.replace(/\/$/, "");
  const res = await fetch(`${base}/.well-known/openid-configuration`);
  if (!res.ok) {
    throw new Error(`OIDC discovery failed (${res.status})`);
  }
  const json = (await res.json()) as Partial<OidcDiscovery>;
  if (!json.issuer || !json.authorization_endpoint || !json.token_endpoint) {
    throw new Error("OIDC discovery document is incomplete");
  }
  return {
    issuer: json.issuer,
    authorization_endpoint: json.authorization_endpoint,
    token_endpoint: json.token_endpoint,
  };
}

export type TokenEndpointResult = {
  access_token: string;
  refresh_token?: string;
  id_token?: string;
  expires_in?: number;
  token_type?: string;
};

/**
 * Authorization code + PKCE exchange for a public client.
 * Does not send a client secret and does not log the response body.
 */
export async function exchangeAuthorizationCode(input: {
  tokenEndpoint: string;
  clientId: string;
  redirectUri: string;
  code: string;
  codeVerifier: string;
}): Promise<TokenEndpointResult> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    code: input.code,
    code_verifier: input.codeVerifier,
  });
  const res = await fetch(input.tokenEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const json = (await res.json().catch(() => ({}))) as Partial<TokenEndpointResult> & {
    error?: string;
  };
  if (!res.ok || !json.access_token) {
    throw new Error(`OIDC token exchange failed (${res.status} ${json.error || "no_token"})`);
  }
  return {
    access_token: json.access_token,
    refresh_token: json.refresh_token,
    id_token: json.id_token,
    expires_in: json.expires_in,
    token_type: json.token_type,
  };
}
