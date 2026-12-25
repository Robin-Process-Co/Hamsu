import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { timingSafeEqual } from "crypto";
import { forbidden } from "../infra/errors";
import { identityPort } from "../infra/identity";

export type Request = { method: string; headers: Record<string, string | string[] | undefined> };

const header = (req: Request, name: string): string | undefined => {
  const value = req.headers[name];
  return (Array.isArray(value) ? value[0] : value)?.trim() || undefined;
};

/** The session cookie is ambient, so a change needs the session's CSRF token as well. */
@Injectable()
export class CsrfGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const cookie = header(req, "cookie");
    if (req.method === "GET" || !cookie) return true;
    const sent = Buffer.from(header(req, "x-hamsu-csrf") ?? "");
    const expected = Buffer.from(await identityPort().sessionCsrfToken(cookie));
    if (sent.length !== expected.length || !timingSafeEqual(sent, expected)) {
      throw forbidden("CSRF_TOKEN_INVALID", "A valid X-Hamsu-CSRF header is required");
    }
    return true;
  }
}

export async function account(req: Request): Promise<string> {
  return (await identityPort().resolveSession(header(req, "cookie"), header(req, "x-session-id"))).userAccountId;
}
