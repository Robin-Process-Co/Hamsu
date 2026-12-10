const MAIN_REALM = "hamsu-main";
const MAIN_CLIENT = "hamsu-pwa";

/** Returns true if the token claims belong to the main PWA IdP and must be rejected. */
export function rejectMainTokenOnAdmin(claims: {
  iss?: string;
  azp?: string;
}): boolean {
  const iss = claims.iss ?? "";
  if (iss.includes(`/realms/${MAIN_REALM}`)) return true;
  if ((claims.azp ?? "") === MAIN_CLIENT) return true;
  return false;
}
