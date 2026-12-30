import { Body, Controller, Get, Post, Req } from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import { IsString, IsUUID, MinLength } from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import type { Request } from "express";
import { authorizeSuperAdminCommand } from "./admin-command";
import { SupportService } from "./support.service";

class DeactivateIncompleteDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  userAccountId!: string;

  @ApiProperty({ format: "uuid" })
  @IsUUID()
  supportTicketId!: string;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  reason!: string;
}

class OpenTicketDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  ticketType!: string;

  @ApiPropertyOptional({ format: "uuid" })
  @IsUUID()
  userAccountId?: string;

  @ApiPropertyOptional()
  @IsString()
  summary?: string;
}

class EnsureCaseDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  userAccountId!: string;
}

/**
 * Support commands of the Admin Panel (D-161). Internal only: they are not a public or Kong
 * route. No permission key is catalogued for them (D-124), so they stay with the Super Admin.
 */
@ApiTags("identity-support")
@ApiBearerAuth("kycCommand")
@ApiHeader({ name: "x-admin-operator-token", required: true, description: "Operator token from the Admin backend (D-161)" })
@ApiHeader({ name: "x-admin-super-admin", required: true, description: "'true' from the Admin backend when the session is its recorded Super Admin; counts only with the realm role in the operator token (D-352)" })
@Controller("internal/identity/support")
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Get("tickets")
  @ApiOperation({ summary: "List open support tickets (identity discrepancies / deactivation)" })
  @ApiOkResponse()
  async listTickets(@Req() req: Request) {
    await authorizeSuperAdminCommand(req.headers, "support.tickets.list", "read");
    return this.support.listOpenTickets();
  }

  @Get("verification/non-iranian-identity")
  @ApiOperation({
    summary: "Non-Iranian identity review queue",
    description:
      "Final decisions are applied only through the internal D-141 command, never on this route.",
  })
  async listNonIranianIdentity(@Req() req: Request) {
    await authorizeSuperAdminCommand(req.headers, "support.non_iranian_identity.list", "read");
    return this.support.listVerificationQueue("non_iranian_identity");
  }

  @Post("tickets")
  @ApiOperation({ summary: "Open a support ticket" })
  async openTicket(@Req() req: Request, @Body() body: OpenTicketDto) {
    await authorizeSuperAdminCommand(req.headers, "support.tickets.open", "sensitive");
    return this.support.openTicket(body);
  }

  @Post("verification/non-iranian-identity/ensure")
  @ApiOperation({ summary: "Ensure a non-Iranian identity case exists for review" })
  async ensureCase(@Req() req: Request, @Body() body: EnsureCaseDto) {
    await authorizeSuperAdminCommand(req.headers, "support.non_iranian_identity.ensure", "sensitive");
    return this.support.ensureNonIranianIdentityCase(body.userAccountId);
  }

  @Post("registration/deactivate-incomplete")
  @ApiOperation({
    summary: "§10 deactivate incomplete registration (unavailable)",
    description:
      "Fail-closed until obligation/contract/finance eligibility integrations and D-124 authorization can be enforced. Missing evidence is not treated as eligibility.",
  })
  async deactivate(@Req() req: Request, @Body() body: DeactivateIncompleteDto) {
    const { operatorId } = await authorizeSuperAdminCommand(req.headers, "support.registration.deactivate_incomplete", "sensitive");
    return this.support.deactivateIncompleteRegistration(operatorId, body);
  }
}
