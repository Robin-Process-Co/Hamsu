/**
 * Main vs Admin plane separation helpers (D-054 / D-055).
 * Main Keycloak / PWA tokens must never authorize Admin Panel surfaces.
 */

export const MAIN_KEYCLOAK_REALM = "hamsu-main";
export const MAIN_PWA_CLIENT_ID = "hamsu-pwa";

export function assertNotAdminSurface(servicePlane: "main" | "admin") {
  if (servicePlane !== "main" && servicePlane !== "admin") {
    throw new Error("Invalid service plane");
  }
}

export function rejectMainTokenOnAdmin(claims: {
  iss?: string;
  azp?: string;
  aud?: string | string[];
}): boolean {
  const iss = claims.iss ?? "";
  if (iss.includes(`/realms/${MAIN_KEYCLOAK_REALM}`)) {
    return true;
  }
  const azp = claims.azp ?? "";
  if (azp === MAIN_PWA_CLIENT_ID) {
    return true;
  }
  return false;
}
