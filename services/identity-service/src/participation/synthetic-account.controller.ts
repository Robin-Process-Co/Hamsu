import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req } from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiProperty, ApiTags } from "@nestjs/swagger";
import { IsInt, IsString, IsUUID, Max, MaxLength, Min, MinLength } from "class-validator";
import type { Request } from "express";
import { authorizeSuperAdminCommand } from "../admin-command";
import { addTestAccount, endTestAccount, MAX_TEST_DAYS, testAccounts, verifyTestAccount } from "./synthetic-account";

class ReasonDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  reason!: string;
}

class AddTestAccountDto extends ReasonDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  userAccountId!: string;

  @ApiProperty({ minimum: 1, maximum: MAX_TEST_DAYS, description: "Days until the entry ends by itself" })
  @IsInt()
  @Min(1)
  @Max(MAX_TEST_DAYS)
  days!: number;
}

/** Accounts of invented people for acceptance sessions on Stage (D-299, D-362). Internal: not routed by the public gateway. */
@ApiTags("identity-test-accounts")
@ApiBearerAuth("kycCommand")
@ApiHeader({ name: "x-admin-operator-token", required: true, description: "Operator token from the Admin backend (D-161)" })
@ApiHeader({ name: "x-admin-super-admin", required: true, description: "'true' from the Admin backend when the session is its recorded Super Admin; counts only with the realm role in the operator token (D-352)" })
@Controller("internal/identity/test-accounts")
export class SyntheticAccountController {
  @Get()
  @ApiOperation({ summary: "The listed test accounts, newest first, and whether the list has an effect on this server" })
  async list(@Req() req: Request) {
    await authorizeSuperAdminCommand(req.headers, "test_account.read", "read");
    return testAccounts();
  }

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary: "List an account as a test account for a limited time",
    description: "409 TEST_ACCOUNTS_CLOSED: not Stage, or switched off. TEST_ACCOUNT_LISTED: already listed. TEST_ACCOUNT_REFUSED: its mailbox is not a test mailbox of this server, it was not registered with the test texts, or it has begun an identity verification.",
  })
  async add(@Req() req: Request, @Body() body: AddTestAccountDto) {
    const { operatorId } = await authorizeSuperAdminCommand(req.headers, "test_account.add", "sensitive");
    return addTestAccount(operatorId, body);
  }

  @Post(":id/verify")
  @HttpCode(200)
  @ApiOperation({
    summary: "Verify a listed person as a test",
    description: "No provider is asked and no verification case is written; it ends with the entry. 409 TEST_ACCOUNT_VERIFIED, TEST_ACCOUNT_ENDED, TEST_VERIFICATION_PERSONS_ONLY, ACCOUNT_NOT_ACTIVE, TEST_ACCOUNTS_CLOSED.",
  })
  async verify(@Req() req: Request, @Param("id", ParseUUIDPipe) id: string, @Body() body: ReasonDto) {
    const { operatorId } = await authorizeSuperAdminCommand(req.headers, "test_account.verify", "sensitive");
    return verifyTestAccount(operatorId, id, body.reason);
  }

  @Post(":id/end")
  @HttpCode(200)
  @ApiOperation({ summary: "End an entry now", description: "404 TEST_ACCOUNT_NOT_FOUND, 409 TEST_ACCOUNT_ENDED." })
  async end(@Req() req: Request, @Param("id", ParseUUIDPipe) id: string, @Body() body: ReasonDto) {
    const { operatorId } = await authorizeSuperAdminCommand(req.headers, "test_account.end", "sensitive");
    return endTestAccount(operatorId, id, body.reason);
  }
}
