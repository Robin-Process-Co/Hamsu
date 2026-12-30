import { Body, Controller, Get, HttpCode, Post, Req } from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiProperty, ApiTags } from "@nestjs/swagger";
import { IsIn, IsString, MaxLength, MinLength } from "class-validator";
import type { Request } from "express";
import { authorizeSuperAdminCommand } from "./admin-command";
import { APPROVAL_PROCESSES, approvalModes, setApprovalMode, type ApprovalProcess, type Approvers } from "./approval-mode";

class ApprovalModeDto {
  @ApiProperty({ enum: APPROVAL_PROCESSES })
  @IsIn(APPROVAL_PROCESSES)
  process!: ApprovalProcess;

  @ApiProperty({ enum: [1, 2], description: "1: the Super Admin alone. 2: always two different operators." })
  @IsIn([1, 2])
  approvers!: Approvers;

  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  reason!: string;
}

/** One or two people for an approval (D-352). Internal: not routed by the public gateway. The Super Admin only, proven by the operator token. */
@ApiTags("identity-approval-mode")
@ApiBearerAuth("kycCommand")
@ApiHeader({ name: "x-admin-operator-token", required: true, description: "Operator token from the Admin backend (D-161)" })
@ApiHeader({ name: "x-admin-super-admin", required: true, description: "'true' from the Admin backend when the session is its recorded Super Admin; counts only with the realm role in the operator token (D-352)" })
@Controller("internal/identity/approval-modes")
export class ApprovalModeController {
  @Get()
  @ApiOperation({ summary: "The setting of each process with its history" })
  async list(@Req() req: Request) {
    await authorizeSuperAdminCommand(req.headers, "approval_mode.read", "read");
    return approvalModes();
  }

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary: "Set one or two people for a process",
    description: "Changes no decided case and completes no waiting approval. 409 APPROVAL_MODE_UNCHANGED: nothing changed.",
  })
  async set(@Req() req: Request, @Body() body: ApprovalModeDto) {
    const { operatorId } = await authorizeSuperAdminCommand(req.headers, "approval_mode.set", "sensitive");
    return setApprovalMode(operatorId, body);
  }
}
