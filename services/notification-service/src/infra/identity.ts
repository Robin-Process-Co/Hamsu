import { unauthorized, unavailable } from "./errors";

/** The Main session is owned by identity-service; this service only asks it (architecture.md §6). */
export type IdentityPort = {
  resolveSession(cookie: string | undefined, sessionId: string | undefined): Promise<{ userAccountId: string }>;
  sessionCsrfToken(cookie: string): Promise<string>;
};

const TIMEOUT_MS = 5000; // architecture.md §3.1
const unverified = () => unavailable("IDENTITY_UNAVAILABLE", "Session could not be verified");

async function ask(path: string, headers: Record<string, string>): Promise<Record<string, unknown>> {
  const base = process.env.IDENTITY_BASE_URL;
  if (!base) throw unverified();
  let status: number;
  let body: Record<string, unknown> | null;
  try {
    const res = await fetch(`${base}${path}`, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    status = res.status;
    body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  } catch {
    throw unverified();
  }
  if (status === 401 || status === 403) throw unauthorized("Session invalid");
  if (status !== 200 || !body) throw unverified();
  return body;
}

export const httpIdentityPort: IdentityPort = {
  async resolveSession(cookie, sessionId) {
    if (!cookie && !sessionId) throw unauthorized();
    const body = await ask("/api/v1/auth/session/me", {
      ...(cookie ? { cookie } : {}),
      ...(sessionId ? { "x-session-id": sessionId } : {}),
    });
    if (typeof body.userAccountId !== "string" || !body.userAccountId) throw unverified();
    return { userAccountId: body.userAccountId };
  },
  async sessionCsrfToken(cookie) {
    const body = await ask("/api/v1/auth/session", { cookie });
    if (typeof body.csrfToken !== "string" || !body.csrfToken) throw unverified();
    return body.csrfToken;
  },
};

let port = httpIdentityPort;
export const identityPort = (): IdentityPort => port;
/** Replaces the adapter in tests. */
export const setIdentityPort = (next: IdentityPort): void => {
  port = next;
};
