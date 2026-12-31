import { Body, Controller, Get, Header, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from "@nestjs/common";
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiCookieAuth, ApiHeader, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiProperty,
  ApiPropertyOptional, ApiTags, ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import type { Request } from "express";
import { authorizeSuperAdminCommand } from "../admin-command";
import { IdentityErrorBodyDto } from "../dto/auth.dto";
import { accountOf } from "../legal/legal.controller";
import { assertBrowserMutation, browserSessionId } from "../oidc/browser-session";
import { SessionService } from "../session.service";
import {
  PRIVACY_REQUEST_TYPES, createPrivacyRequest, movePrivacyRequest, ownPrivacyRequests, privacyRequest, privacyRequests, type PrivacyRequestType,
} from "./privacy-request";

class PrivacyRequestDto {
  @ApiProperty({ enum: PRIVACY_REQUEST_TYPES })
  @IsIn(PRIVACY_REQUEST_TYPES)
  type!: PrivacyRequestType;

  @ApiPropertyOptional({ maxLength: 2000, description: "What it is about. Required for a correction." })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;
}

class PrivacyRequestListDto {
  @ApiPropertyOptional({ enum: ["open", "closed"], default: "open" })
  @IsOptional()
  @IsIn(["open", "closed"])
  state?: "open" | "closed";
}

class DeclineDto {
  @ApiProperty({ maxLength: 4000, description: "What the person reads" })
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  answer!: string;
}

class AnswerDto extends DeclineDto {
  @ApiProperty({ maxLength: 1000, description: "How the person's authority was checked. For operators only." })
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  authorityCheck!: string;
}

/** Main plane. Requests of the signed-in person about their own data (D-350). Open to every signed-in account, whatever its verification says. */
@ApiTags("privacy")
@ApiCookieAuth("__Host-hamsu_session")
@ApiUnauthorizedResponse({ type: IdentityErrorBodyDto })
@Controller("api/v1/auth/privacy-requests")
export class PrivacyRequestController {
  constructor(private readonly sessions: SessionService) {}

  @Get()
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "This account's requests and their answers, newest first" })
  @ApiOkResponse({ description: "{ requests: [{ id, reference, type, status: received | in_review | answered | declined, createdAt, description, answer | null, answeredAt | null }] }" })
  async list(@Headers("cookie") cookieHeader?: string) {
    return ownPrivacyRequests(await accountOf(this.sessions, browserSessionId(cookieHeader)));
  }

  @Post()
  @ApiHeader({ name: "x-hamsu-csrf", required: true })
  @ApiOperation({ summary: "Send a request", description: "Recorded and answered by a person. It is no approval: nothing is disclosed, changed, closed or deleted by it." })
  @ApiOkResponse({ description: "{ id, reference, type, status: \"received\", createdAt }" })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiConflictResponse({ type: IdentityErrorBodyDto, description: "PRIVACY_REQUEST_OPEN: one of this type is open" })
  async create(
    @Body() body: PrivacyRequestDto,
    @Headers("cookie") cookieHeader?: string,
    @Headers("x-hamsu-csrf") csrfHeader?: string,
    @Headers("origin") origin?: string,
    @Headers("referer") referer?: string,
  ) {
    return createPrivacyRequest(await accountOf(this.sessions, assertBrowserMutation({ cookieHeader, csrfHeader, origin, referer })), body);
  }
}

/** For operators. Internal: not routed by the public gateway. No permission key is approved for it, so it stays with the Super Admin (D-124). */
@ApiTags("identity-privacy")
@ApiBearerAuth("kycCommand")
@ApiHeader({ name: "x-admin-operator-token", required: true, description: "Operator token from the Admin backend (D-161)" })
@ApiHeader({ name: "x-admin-super-admin", required: true, description: "'true' from the Admin backend when the session is its recorded Super Admin; counts only with the realm role in the operator token (D-352)" })
@Controller("internal/identity/privacy-requests")
export class PrivacyRequestCommandController {
  @Get()
  @ApiOperation({ summary: "The open requests, oldest first, or the closed ones" })
  async list(@Req() req: Request, @Query() query: PrivacyRequestListDto) {
    await authorizeSuperAdminCommand(req.headers, "privacy_request.list", "read");
    return privacyRequests(query.state !== "closed");
  }

  @Get(":id")
  @ApiOperation({ summary: "One request with what the person wrote and its steps" })
  @ApiNotFoundResponse({ description: "PRIVACY_REQUEST_NOT_FOUND" })
  async read(@Req() req: Request, @Param("id", ParseUUIDPipe) id: string) {
    await authorizeSuperAdminCommand(req.headers, "privacy_request.read", "read");
    return privacyRequest(id);
  }

  @Post(":id/take")
  @HttpCode(200)
  @ApiOperation({ summary: "Take a received request into review", description: "409 PRIVACY_REQUEST_CHANGED: nothing changed." })
  async take(@Req() req: Request, @Param("id", ParseUUIDPipe) id: string) {
    const { operatorId } = await authorizeSuperAdminCommand(req.headers, "privacy_request.take", "sensitive");
    return movePrivacyRequest(operatorId, id, { status: "in_review" });
  }

  @Post(":id/answer")
  @HttpCode(200)
  @ApiOperation({ summary: "Answer a request in review", description: "Records the answer only; it carries out nothing. 409 PRIVACY_REQUEST_CHANGED: nothing changed." })
  async answer(@Req() req: Request, @Param("id", ParseUUIDPipe) id: string, @Body() body: AnswerDto) {
    const { operatorId } = await authorizeSuperAdminCommand(req.headers, "privacy_request.answer", "sensitive");
    return movePrivacyRequest(operatorId, id, { status: "answered", answer: body.answer, authorityCheck: body.authorityCheck });
  }

  @Post(":id/decline")
  @HttpCode(200)
  @ApiOperation({ summary: "Decline a request in review, with the reason the person reads", description: "409 PRIVACY_REQUEST_CHANGED: nothing changed." })
  async decline(@Req() req: Request, @Param("id", ParseUUIDPipe) id: string, @Body() body: DeclineDto) {
    const { operatorId } = await authorizeSuperAdminCommand(req.headers, "privacy_request.decline", "sensitive");
    return movePrivacyRequest(operatorId, id, { status: "declined", answer: body.answer });
  }
}
