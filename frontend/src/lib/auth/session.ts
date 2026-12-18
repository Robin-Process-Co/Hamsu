/**
 * Legacy client session marker. Access and refresh tokens are never stored.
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
  sessionStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      sessionId: session.sessionId,
      userAccountId: session.userAccountId,
    }),
  );
}

export function loadSession(): StoredSession | null {
  if (typeof window === "undefined") return null;
  const raw = sessionStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredSession;
    if (!parsed.sessionId || !parsed.userAccountId) return null;
    return { sessionId: parsed.sessionId, userAccountId: parsed.userAccountId };
  } catch {
    return null;
  }
}

export function clearSession(): void {
  if (typeof window === "undefined") return;
  sessionStorage.removeItem(STORAGE_KEY);
}
