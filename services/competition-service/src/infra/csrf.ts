import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { timingSafeEqual } from "crypto";
import { forbidden } from "./errors";
import { identityPort } from "./identity";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Cross-site request protection for cookie-authenticated commands.
 *
 * The Main session is an ambient cookie, so every state-changing public request must carry
 * the session's CSRF token in `X-Hamsu-CSRF`, as identity-service requires for its own
 * commands. The token is issued and owned by identity-service; this service only compares
 * the header with the value identity reports for the same cookie. Internal Admin commands
 * are bearer-authenticated and carry no cookie, so they are outside this check.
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
    const token = (Array.isArray(sent) ? sent[0] : sent) ?? "";
    const expected = await identityPort().sessionCsrfToken(cookie);
    const a = Buffer.from(token, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length === 0 || a.length !== b.length || !timingSafeEqual(a, b)) {
      throw forbidden("CSRF_TOKEN_INVALID", "A valid X-Hamsu-CSRF header is required");
    }
    return true;
  }
}
