import { CanActivate, Controller, Get, HttpCode, Injectable, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { listInbox, markAllRead, markRead, unreadCount } from "../center/inbox";
import { notFound } from "../infra/errors";
import { account, CsrfGuard, type Request } from "./session";

/** M08 is deferred (main-menu.md): the routes exist only where the flag is set on purpose. */
@Injectable()
export class CenterEnabledGuard implements CanActivate {
  canActivate(): boolean {
    if (process.env.NOTIFICATION_CENTER_ENABLED !== "true") throw notFound();
    return true;
  }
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
