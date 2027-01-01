import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req } from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiProperty, ApiTags } from "@nestjs/swagger";
import { IsInt, IsString, IsUUID, Max, MaxLength, Min, MinLength } from "class-validator";
import type { Request } from "express";
import { authorizeSuperAdminCommand } from "../admin-command";
import { endIdentityTest, identityTests, MAX_TEST_HOURS, openIdentityTest } from "./identity-test-window";

class EndIdentityTestDto {
  @ApiProperty({ description: "Kept permanently and never changed: no personal data of anybody" })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  reason!: string;
}

class OpenIdentityTestDto extends EndIdentityTestDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  userAccountId!: string;

  @ApiProperty({ minimum: 1, maximum: MAX_TEST_HOURS, description: "Hours until the window ends by itself" })
  @IsInt()
  @Min(1)
  @Max(MAX_TEST_HOURS)
  hours!: number;

  @ApiProperty({ description: "Where the price of each question and the limit are approved. Kept permanently and never changed: no personal data of anybody" })
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  costApproval!: string;
}

/** The window in which one person's own identity is checked at the provider on Stage. Internal: not routed by the public gateway. */
@ApiTags("identity-tests")
@ApiBearerAuth("kycCommand")
@ApiHeader({ name: "x-admin-operator-token", required: true, description: "Operator token from the Admin backend (D-161)" })
@ApiHeader({ name: "x-admin-super-admin", required: true, description: "'true' from the Admin backend when the session is its recorded Super Admin; counts only with the realm role in the operator token (D-352)" })
@Controller("internal/identity/identity-tests")
export class IdentityTestWindowController {
  @Get()
  @ApiOperation({ summary: "The windows, newest first, what was asked in each, and whether they have an effect on this server" })
  async list(@Req() req: Request) {
    await authorizeSuperAdminCommand(req.headers, "identity_test.read", "read");
    return identityTests();
  }

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary: "Open the window of one account for a limited time",
    description: "Asks nothing and switches no provider service on. Each of the mobile match, the video and the inquiry is asked once in 30 days. 404 ACCOUNT_NOT_FOUND. 409 IDENTITY_TESTS_CLOSED: not Stage, or switched off. IDENTITY_TEST_RUNNING: another one is open. ACCOUNT_NOT_ACTIVE. IDENTITY_TEST_REFUSED: no Iranian person, ever listed as a test account, or registered with the test texts. IDENTITY_TEST_ASKED: the provider was asked about the account in the last 30 days, or both SMS codes of that time were used. IDENTITY_TEST_LIMIT: three in 30 days for one account, all unused. IDENTITY_TEST_NO_SMS: the account gets no SMS on this server.",
  })
  async open(@Req() req: Request, @Body() body: OpenIdentityTestDto) {
    const { operatorId } = await authorizeSuperAdminCommand(req.headers, "identity_test.open", "sensitive");
    return openIdentityTest(operatorId, body);
  }

  @Post(":id/end")
  @HttpCode(200)
  @ApiOperation({ summary: "End a window now", description: "404 IDENTITY_TEST_NOT_FOUND, 409 IDENTITY_TEST_ENDED." })
  async end(@Req() req: Request, @Param("id", ParseUUIDPipe) id: string, @Body() body: EndIdentityTestDto) {
    const { operatorId } = await authorizeSuperAdminCommand(req.headers, "identity_test.end", "sensitive");
    return endIdentityTest(operatorId, id, body.reason);
  }
}
