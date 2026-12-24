import { Body, CanActivate, Controller, Get, Injectable, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { notFound } from "../infra/errors";
import { createTicket, customerReply, listOwnTickets, markRead, ownConversation, reopenTicket } from "../support/tickets";
import { account, CsrfGuard, type Request } from "./session";

/** Support policies are not approved: closed unless set on purpose, and Kong has no route. */
@Injectable()
export class SupportEnabledGuard implements CanActivate {
  canActivate(): boolean {
    if (process.env.CUSTOMER_SUPPORT_ENABLED !== "true") throw notFound();
    return true;
  }
}

type Message = { subject?: unknown; body?: unknown; clientKey?: unknown; organizationRef?: unknown };

@ApiTags("support")
@UseGuards(SupportEnabledGuard, CsrfGuard)
@Controller("api/v1/support-tickets")
export class SupportController {
  @Get()
  @ApiOperation({ summary: "Own tickets (DRAFT; not activated)" })
  async list(@Req() req: Request) {
    return listOwnTickets(await account(req));
  }

  @Post()
  async create(@Req() req: Request, @Body() body: Message) {
    return { id: await createTicket(await account(req), body ?? {}) };
  }

  @Get(":id")
  async conversation(@Req() req: Request, @Param("id") id: string, @Query("after") after?: string) {
    return ownConversation(await account(req), id, after);
  }

  @Post(":id/messages")
  async reply(@Req() req: Request, @Param("id") id: string, @Body() body: Message) {
    return { id: await customerReply(await account(req), id, body ?? {}) };
  }

  @Post(":id/reopen")
  @ApiOperation({ summary: "Reopen within 7 days of resolution (DRAFT)" })
  async reopen(@Req() req: Request, @Param("id") id: string, @Body() body: { reason?: unknown }) {
    await reopenTicket(await account(req), id, body ?? {});
  }

  @Post(":id/read")
  async read(@Req() req: Request, @Param("id") id: string, @Body() body: { seq?: unknown }) {
    await markRead(await account(req), id, body?.seq);
  }
}
