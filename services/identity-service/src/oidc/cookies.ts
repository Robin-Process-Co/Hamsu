export const SESSION_COOKIE = "__Host-hamsu_session";
export const OIDC_COOKIE = "__Host-hamsu_oidc";
export const CSRF_COOKIE = "__Host-hamsu_csrf";

function serialize(name: string, value: string, maxAge: number, httpOnly: boolean): string {
  const parts = [
    `${name}=${value}`,
    "Path=/",
    "Secure",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  if (httpOnly) parts.push("HttpOnly");
  return parts.join("; ");
}

export function sessionCookie(sessionId: string, maxAgeSeconds: number): string {
  return serialize(SESSION_COOKIE, sessionId, Math.max(0, maxAgeSeconds), true);
}

export function oidcBindingCookie(binding: string): string {
  return serialize(OIDC_COOKIE, binding, 600, true);
}

export function csrfCookie(token: string, maxAgeSeconds: number): string {
  return serialize(CSRF_COOKIE, token, Math.max(0, maxAgeSeconds), false);
}

export function clearCookie(name: string): string {
  return serialize(name, "", 0, name !== CSRF_COOKIE);
}

export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    if (trimmed.slice(0, eq) === name) return trimmed.slice(eq + 1);
  }
  return null;
}
