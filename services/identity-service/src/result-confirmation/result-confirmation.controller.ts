import { Body, Controller, Header, HttpCode, Post, Req } from "@nestjs/common";
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiConflictResponse, ApiForbiddenResponse, ApiOkResponse, ApiOperation, ApiProperty,
  ApiServiceUnavailableResponse, ApiTags, ApiTooManyRequestsResponse, ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { IsIn, IsUUID, Matches } from "class-validator";
import type { Request } from "express";
import { requireResultConfirmationCaller } from "../participation/service-caller";
import { ResultConfirmationService, type Confirmation, type ConfirmationRole } from "./result-confirmation.service";

export class ConfirmationCloseDto {
  @ApiProperty({ format: "uuid", description: "One per organizer set, one per allocation of a winner" })
  @IsUUID() confirmation_id!: string;
  @ApiProperty({ enum: ["organizer", "winner"] })
  @IsIn(["organizer", "winner"]) role!: ConfirmationRole;
  @ApiProperty({ format: "uuid" })
  @IsUUID() party_id!: string;
}
export class ConfirmationCodeDto extends ConfirmationCloseDto {
  @ApiProperty({ format: "uuid", description: "The signed-in account, taken from the session and never from a request body" })
  @IsUUID() account_id!: string;
}
export class ConfirmationCheckDto extends ConfirmationCodeDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID() request_id!: string;
  @ApiProperty({ pattern: "^[0-9]{6}$" })
  @Matches(/^[0-9]{6}$/) code!: string;
}

const verified = {
  type: "object", required: ["verified_at", "authority_id", "evidence_id"],
  properties: {
    verified_at: { type: "string", format: "date-time" },
    authority_id: { type: "string", format: "uuid", nullable: true },
    evidence_id: { type: "string", format: "uuid" },
  },
};
const sent = {
  type: "object", required: ["request_id", "send_outcome", "expires_at", "resend_available_at", "attempts_left"],
  properties: {
    request_id: { type: "string", format: "uuid" },
    send_outcome: { type: "string", enum: ["accepted", "unknown"] },
    expires_at: { type: "string", format: "date-time" },
    resend_available_at: { type: "string", format: "date-time" },
    attempts_left: { type: "integer" },
  },
};

const confirmation = (body: ConfirmationCodeDto): Confirmation => ({
  confirmationId: body.confirmation_id, role: body.role, partyId: body.party_id, accountId: body.account_id,
});

/** Internal contract for competition-service (D-291). Kong does not route `internal/`. */
@ApiTags("identity-result-confirmation")
@ApiBearerAuth("mainService")
@ApiUnauthorizedResponse({ description: "SERVICE_TOKEN_REJECTED" })
@ApiForbiddenResponse({ description: "SERVICE_CLIENT_REJECTED, NOT_ACTING_FOR_PARTY, MOBILE_NOT_VERIFIED, the participation reason, or on Stage SYNTHETIC_ACCOUNT_REQUIRED" })
@Controller("internal/identity/result-confirmation")
export class ResultConfirmationController {
  constructor(private readonly confirmations: ResultConfirmationService) {}

  @Post("code")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Send the code with which a party confirms a competition result",
    description: "A new code replaces the earlier one. For a confirmation that is already verified nothing is sent and the first result is returned. On Stage only listed test accounts confirm, and every code goes to the one test number of that server (D-362).",
  })
  @ApiOkResponse({ schema: { oneOf: [sent, verified] } })
  @ApiConflictResponse({ description: "CONFIRMATION_MISMATCH" })
  @ApiTooManyRequestsResponse({ description: "CODE_RESEND_TOO_EARLY (resend_available_at), CODE_SEND_LIMIT, CODE_ATTEMPTS_EXCEEDED (retry_at)" })
  @ApiServiceUnavailableResponse({
    description: "SMS_NOT_SENT (surely not sent; resend_available_at), SMS_NOT_AVAILABLE, PARTICIPATION_CALLER_UNCONFIGURED, SERVICE_KEYS_UNAVAILABLE",
  })
  async code(@Req() req: Request, @Body() body: ConfirmationCodeDto) {
    await requireResultConfirmationCaller(req.headers.authorization);
    return this.confirmations.sendCode(confirmation(body));
  }

  @Post("check")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Check the code and store who confirmed",
    description: "Repeating the call for a verified confirmation returns the first result. The code must not be logged or stored by the caller.",
  })
  @ApiOkResponse({ schema: verified })
  @ApiBadRequestResponse({ description: "CODE_INVALID: wrong, expired, replaced or unknown" })
  @ApiConflictResponse({ description: "CONFIRMATION_MISMATCH, CONFIRMER_CHANGED" })
  @ApiTooManyRequestsResponse({ description: "CODE_ATTEMPTS_EXCEEDED (retry_at)" })
  @ApiServiceUnavailableResponse({ description: "PARTICIPATION_CALLER_UNCONFIGURED, SERVICE_KEYS_UNAVAILABLE" })
  async check(@Req() req: Request, @Body() body: ConfirmationCheckDto) {
    await requireResultConfirmationCaller(req.headers.authorization);
    return this.confirmations.check({ ...confirmation(body), requestId: body.request_id, code: body.code });
  }

  @Post("close")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Close the open code of a confirmation and say whether it is verified",
    description: "For the end of the window and the recovery after a lost answer. After `verified: null` no code sent before can succeed. Counts as no attempt. An unknown confirmation answers null too.",
  })
  @ApiOkResponse({
    schema: {
      type: "object", required: ["verified"],
      properties: {
        verified: {
          ...verified, nullable: true, required: [...verified.required, "account_id"],
          properties: { ...verified.properties, account_id: { type: "string", format: "uuid" } },
        },
      },
    },
  })
  @ApiConflictResponse({ description: "CONFIRMATION_MISMATCH" })
  @ApiServiceUnavailableResponse({ description: "PARTICIPATION_CALLER_UNCONFIGURED, SERVICE_KEYS_UNAVAILABLE" })
  async close(@Req() req: Request, @Body() body: ConfirmationCloseDto) {
    await requireResultConfirmationCaller(req.headers.authorization);
    return this.confirmations.close({ confirmationId: body.confirmation_id, role: body.role, partyId: body.party_id });
  }
}
