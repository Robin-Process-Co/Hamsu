/**
 * Client session storage for main-plane product auth_session + optional Keycloak tokens.
 * Never logs token values.
 */

const STORAGE_KEY = "hamsu.main.session.v1";

export type StoredSession = {
  sessionId: string;
  userAccountId: string;
  accessToken?: string | null;
  refreshToken?: string | null;
};

export function saveSession(session: StoredSession): void {
  if (typeof window === "undefined") return;
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
}

export function loadSession(): StoredSession | null {
  if (typeof window === "undefined") return null;
  const raw = sessionStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredSession;
    if (!parsed.sessionId || !parsed.userAccountId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearSession(): void {
  if (typeof window === "undefined") return;
  sessionStorage.removeItem(STORAGE_KEY);
}
