const MAIN_REALM = "hamsu-main";
const MAIN_CLIENT = "hamsu-pwa";

function issuerEqual(left: string, right: string): boolean {
  return left.replace(/\/$/, "") === right.replace(/\/$/, "") && left.length > 0;
}

/**
 * Returns true when claims belong to the main PWA identity plane and must be rejected.
 * Keycloak realm/client checks stay in force. `MAIN_OIDC_ISSUER` / `MAIN_OIDC_CLIENT_ID`
 * cover a second IdP instance (authentik spike) without treating tenants as isolation.
 */
export function rejectMainTokenOnAdmin(
  claims: {
    iss?: string;
    azp?: string;
    aud?: string | string[];
  },
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const iss = claims.iss ?? "";
  if (iss.includes(`/realms/${MAIN_REALM}`)) return true;
  if ((claims.azp ?? "") === MAIN_CLIENT) return true;
  const mainIssuer = env.MAIN_OIDC_ISSUER || "";
  if (mainIssuer && issuerEqual(iss, mainIssuer)) return true;
  const mainClient = env.MAIN_OIDC_CLIENT_ID || "";
  if (mainClient && (claims.azp ?? "") === mainClient) return true;
  if (mainClient) {
    const aud = claims.aud;
    if (typeof aud === "string" && aud === mainClient) return true;
    if (Array.isArray(aud) && aud.some((value) => value === mainClient)) return true;
  }
  return false;
}
