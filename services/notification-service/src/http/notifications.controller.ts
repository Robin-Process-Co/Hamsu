import { CanActivate, Controller, ExecutionContext, Get, HttpCode, Injectable, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { timingSafeEqual } from "crypto";
import { listInbox, markAllRead, markRead, unreadCount } from "../center/inbox";
import { forbidden, notFound } from "../infra/errors";
import { identityPort } from "../infra/identity";

type Request = { method: string; headers: Record<string, string | string[] | undefined> };

const header = (req: Request, name: string): string | undefined => {
  const value = req.headers[name];
  return (Array.isArray(value) ? value[0] : value)?.trim() || undefined;
};

/** M08 is deferred (main-menu.md): the routes exist only where the flag is set on purpose. */
@Injectable()
export class CenterEnabledGuard implements CanActivate {
  canActivate(): boolean {
    if (process.env.NOTIFICATION_CENTER_ENABLED !== "true") throw notFound();
    return true;
  }
}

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

async function account(req: Request): Promise<string> {
  return (await identityPort().resolveSession(header(req, "cookie"), header(req, "x-session-id"))).userAccountId;
}

@ApiTags("notifications")
@UseGuards(CenterEnabledGuard, CsrfGuard)
@Controller("api/v1/notifications")
export class NotificationsController {
  @Get()
  @ApiOperation({ summary: "Own notifications, newest first (DRAFT transport; M08 is not activated)" })
  async list(
    @Req() req: Request,
    @Query("unread") unread?: string,
    @Query("limit") limit?: string,
    @Query("cursor") cursor?: string,
  ) {
    return listInbox(await account(req), { unreadOnly: unread === "true", limit, cursor });
  }

  @Get("unread-count")
  @ApiOperation({ summary: "Authoritative unread count of the signed-in account" })
  async count(@Req() req: Request) {
    return { unread: await unreadCount(await account(req)) };
  }

  @Post("read-all")
  @HttpCode(204)
  async readAll(@Req() req: Request) {
    await markAllRead(await account(req));
  }

  @Post(":id/read")
  @HttpCode(204)
  async read(@Req() req: Request, @Param("id") id: string) {
    await markRead(await account(req), id);
  }
}
