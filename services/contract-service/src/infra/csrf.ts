import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { timingSafeEqual } from "crypto";
import { forbidden, unauthorized, unavailable } from "./errors";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const TIMEOUT_MS = 5000; // architecture.md §3.1

/** The CSRF token identity-service issued for the session behind this cookie. */
export type CsrfSource = (cookie: string) => Promise<string>;

const httpCsrfSource: CsrfSource = async (cookie) => {
  const base = process.env.IDENTITY_BASE_URL;
  const down = () => unavailable("IDENTITY_UNAVAILABLE", "Session could not be verified");
  if (!base) throw down();
  let status: number;
  let body: { csrfToken?: unknown } | null;
  try {
    const res = await fetch(`${base}/api/v1/auth/session`, { headers: { cookie }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    status = res.status;
    body = (await res.json().catch(() => null)) as { csrfToken?: unknown } | null;
  } catch {
    throw down();
  }
  if (status === 401 || status === 403) throw unauthorized("Session invalid");
  if (status !== 200 || typeof body?.csrfToken !== "string" || !body.csrfToken) throw down();
  return body.csrfToken;
};
let source: CsrfSource = httpCsrfSource;
/** Replaces the source in tests; `null` returns to identity-service. */
export function setCsrfSource(next: CsrfSource | null): void {
  source = next ?? httpCsrfSource;
}

/**
 * Cross-site request protection for cookie-authenticated commands, the same rule as in the other
 * Main services: every state-changing request under `/api/` carries the session's CSRF token in
 * `X-Hamsu-CSRF`. The token is issued and owned by identity-service. Internal Admin commands are
 * bearer-authenticated and carry no cookie, so they are outside this check.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<{ method: string; path: string; headers: Record<string, string | string[] | undefined> }>();
    if (SAFE_METHODS.has(req.method.toUpperCase()) || !req.path.startsWith("/api/")) return true;
    const cookie = req.headers.cookie;
    // No cookie: the handler's own session check answers 401.
    if (typeof cookie !== "string" || !cookie) return true;
    const sent = req.headers["x-hamsu-csrf"];
    const a = Buffer.from((Array.isArray(sent) ? sent[0] : sent) ?? "", "utf8");
    const b = Buffer.from(await source(cookie), "utf8");
    if (a.length === 0 || a.length !== b.length || !timingSafeEqual(a, b)) {
      throw forbidden("CSRF_TOKEN_INVALID", "A valid X-Hamsu-CSRF header is required");
    }
    return true;
  }
}
