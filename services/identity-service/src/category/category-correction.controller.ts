import { Body, Controller, Get, Header, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from "@nestjs/common";
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiCookieAuth, ApiHeader, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiProperty,
  ApiPropertyOptional, ApiServiceUnavailableResponse, ApiTags, ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from "class-validator";
import type { Request } from "express";
import { authorizeSuperAdminCommand } from "../admin-command";
import { IdentityErrorBodyDto } from "../dto/auth.dto";
import { accountOf } from "../legal/legal.controller";
import { assertBrowserMutation, browserSessionId } from "../oidc/browser-session";
import { SessionService } from "../session.service";
import { latinDigitsTransform } from "../validation/iran";
import { IsCountryCode, IsIranianMobile, IsIranianNationalId } from "../validation/validators";
import {
  CategoryCorrectionService, PERSON_CATEGORIES, categoryRequest, categoryRequests, moveCategoryRequest, type PersonCategory,
} from "./category-correction";

class TargetDto {
  @ApiProperty({ enum: PERSON_CATEGORIES })
  @IsIn(PERSON_CATEGORIES)
  targetCategory!: PersonCategory;

  @ApiPropertyOptional({ maxLength: 100, description: "For iranian_individual, as on the national card. Required when the account has no first name" })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  firstName?: string;

  @ApiPropertyOptional({ maxLength: 100, description: "For iranian_individual, as on the national card. Required when the account has no last name" })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  lastName?: string;

  @ApiPropertyOptional({ description: "Required for iranian_individual" })
  @IsOptional()
  @Transform(latinDigitsTransform)
  @IsIranianNationalId()
  nationalId?: string;

  @ApiPropertyOptional({ description: "Required for iranian_individual" })
  @IsOptional()
  @Transform(latinDigitsTransform)
  @IsIranianMobile()
  mobile?: string;

  @ApiPropertyOptional({ description: "Required for non_iranian_individual, ISO 3166-1 alpha-2 (not IR)" })
  @IsOptional()
  @IsCountryCode({ exclude: ["IR"] })
  nationality?: string;
}

class CorrectionDto extends TargetDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  challengeId!: string;

  @ApiProperty({ description: "The code from the e-mail" })
  @Transform(latinDigitsTransform)
  @IsString()
  @MinLength(1)
  @MaxLength(12)
  code!: string;
}

class CategoryRequestDto extends TargetDto {
  @ApiProperty({ maxLength: 2000, description: "Why the category is wrong" })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  reason!: string;

  @ApiProperty({ maxLength: 2000, description: "What the person can show for it, in words. No file is taken here." })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  evidence!: string;
}

class CategoryListDto {
  @ApiPropertyOptional({ enum: ["open", "closed"], default: "open" })
  @IsOptional()
  @IsIn(["open", "closed"])
  state?: "open" | "closed";
}

class DeclineCategoryDto {
  @ApiProperty({ maxLength: 4000, description: "What the person reads" })
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  answer!: string;
}

class ApproveCategoryDto extends DeclineCategoryDto {
  @ApiProperty({ maxLength: 1000, description: "Which evidence was checked and how. For operators only." })
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  evidenceCheck!: string;
}

/** Main plane. Whether the signed-in person is registered as Iranian or not (D-348). */
@ApiTags("category-correction")
@ApiCookieAuth("__Host-hamsu_session")
@ApiUnauthorizedResponse({ type: IdentityErrorBodyDto })
@Controller("api/v1/auth/category-correction")
export class CategoryCorrectionController {
  constructor(private readonly sessions: SessionService, private readonly corrections: CategoryCorrectionService) {}

  @Get()
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Which way of correction is open for this account" })
  @ApiOkResponse({ description: "{ category, path: self | request | none, reason: null | VERIFICATION_STARTED | COMPANY_ACCOUNT | ACCOUNT_NOT_ACTIVE, targets[], openRequest | null, lastAnswered | null }; a request is { id, reference, status, currentCategory, targetCategory, createdAt, answer | null, answeredAt | null }" })
  async state(@Headers("cookie") cookieHeader?: string) {
    return this.corrections.state(await accountOf(this.sessions, browserSessionId(cookieHeader)));
  }

  @Post("code")
  @HttpCode(200)
  @ApiHeader({ name: "x-hamsu-csrf", required: true })
  @ApiOperation({ summary: "Send a code to the e-mail address of the account, before a correction without a request" })
  @ApiOkResponse({ description: "{ challengeId, expiresAt, resendAvailableAt }" })
  @ApiConflictResponse({ type: IdentityErrorBodyDto, description: "CATEGORY_REVIEW_REQUIRED, CATEGORY_CORRECTION_NOT_POSSIBLE" })
  @ApiServiceUnavailableResponse({ type: IdentityErrorBodyDto, description: "EMAIL_DELIVERY_FAILED" })
  async code(
    @Headers("cookie") cookieHeader?: string, @Headers("x-hamsu-csrf") csrfHeader?: string,
    @Headers("origin") origin?: string, @Headers("referer") referer?: string,
  ) {
    return this.corrections.sendCode(await accountOf(this.sessions, assertBrowserMutation({ cookieHeader, csrfHeader, origin, referer })));
  }

  @Post()
  @HttpCode(200)
  @ApiHeader({ name: "x-hamsu-csrf", required: true })
  @ApiOperation({ summary: "Correct the category with that code", description: "Only while the verification has not begun; checked again at the moment of the change." })
  @ApiOkResponse({ description: "{ category }" })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiConflictResponse({ type: IdentityErrorBodyDto, description: "CATEGORY_REVIEW_REQUIRED, CATEGORY_CHANGED: nothing changed and the code stays valid. DUPLICATE_IDENTIFIER (field): nothing changed and the code is used up" })
  async correct(
    @Body() body: CorrectionDto,
    @Headers("cookie") cookieHeader?: string, @Headers("x-hamsu-csrf") csrfHeader?: string,
    @Headers("origin") origin?: string, @Headers("referer") referer?: string,
  ) {
    return this.corrections.correct(await accountOf(this.sessions, assertBrowserMutation({ cookieHeader, csrfHeader, origin, referer })), body);
  }

  @Post("request")
  @ApiHeader({ name: "x-hamsu-csrf", required: true })
  @ApiOperation({ summary: "Ask for a correction after the verification began", description: "A person reviews it. The request itself changes nothing." })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiConflictResponse({ type: IdentityErrorBodyDto, description: "CATEGORY_REQUEST_OPEN, CATEGORY_REQUEST_NOT_NEEDED, CATEGORY_CORRECTION_NOT_POSSIBLE" })
  async request(
    @Body() body: CategoryRequestDto,
    @Headers("cookie") cookieHeader?: string, @Headers("x-hamsu-csrf") csrfHeader?: string,
    @Headers("origin") origin?: string, @Headers("referer") referer?: string,
  ) {
    return this.corrections.request(await accountOf(this.sessions, assertBrowserMutation({ cookieHeader, csrfHeader, origin, referer })), body);
  }
}

/** For the Super Admin, who approves finally (D-348 item 2). Internal: not routed by the public gateway. */
@ApiTags("identity-category-correction")
@ApiBearerAuth("kycCommand")
@ApiHeader({ name: "x-admin-operator-token", required: true, description: "Operator token from the Admin backend (D-161)" })
@ApiHeader({ name: "x-admin-super-admin", required: true, description: "'true' from the Admin backend when the session is its recorded Super Admin; counts only with the realm role in the operator token (D-352)" })
@Controller("internal/identity/category-corrections")
export class CategoryCorrectionCommandController {
  @Get()
  @ApiOperation({ summary: "The open requests, oldest first, or the closed ones" })
  async list(@Req() req: Request, @Query() query: CategoryListDto) {
    await authorizeSuperAdminCommand(req.headers, "category_correction.list", "read");
    return categoryRequests(query.state !== "closed");
  }

  @Get(":id")
  @ApiOperation({ summary: "One request with what the person wrote, the cases, restrictions and earlier changes of the account and the steps so far" })
  @ApiNotFoundResponse({ description: "CATEGORY_REQUEST_NOT_FOUND" })
  async read(@Req() req: Request, @Param("id", ParseUUIDPipe) id: string) {
    await authorizeSuperAdminCommand(req.headers, "category_correction.read", "read");
    return categoryRequest(id);
  }

  @Post(":id/take")
  @HttpCode(200)
  @ApiOperation({ summary: "Take a received request into review", description: "409 CATEGORY_REQUEST_CHANGED: nothing changed." })
  async take(@Req() req: Request, @Param("id", ParseUUIDPipe) id: string) {
    const { operatorId } = await authorizeSuperAdminCommand(req.headers, "category_correction.take", "sensitive");
    return moveCategoryRequest(operatorId, id, { status: "in_review" });
  }

  @Post(":id/approve")
  @HttpCode(200)
  @ApiOperation({ summary: "Approve a request in review and change the category",
    description: "Closes the earlier cases and starts the verification again. 409 CATEGORY_REQUEST_CHANGED, CATEGORY_CHANGED, DUPLICATE_IDENTIFIER, IRANIAN_PATH_REQUIRED, CATEGORY_CORRECTION_NOT_POSSIBLE: nothing changed." })
  async approve(@Req() req: Request, @Param("id", ParseUUIDPipe) id: string, @Body() body: ApproveCategoryDto) {
    const { operatorId } = await authorizeSuperAdminCommand(req.headers, "category_correction.approve", "sensitive");
    return moveCategoryRequest(operatorId, id, { status: "approved", answer: body.answer, evidenceCheck: body.evidenceCheck });
  }

  @Post(":id/decline")
  @HttpCode(200)
  @ApiOperation({ summary: "Decline a request in review, with the reason the person reads", description: "409 CATEGORY_REQUEST_CHANGED: nothing changed." })
  async decline(@Req() req: Request, @Param("id", ParseUUIDPipe) id: string, @Body() body: DeclineCategoryDto) {
    const { operatorId } = await authorizeSuperAdminCommand(req.headers, "category_correction.decline", "sensitive");
    return moveCategoryRequest(operatorId, id, { status: "declined", answer: body.answer });
  }
}
