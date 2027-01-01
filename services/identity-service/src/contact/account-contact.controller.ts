import { Body, Controller, Header, HttpCode, NotFoundException, Post, Req } from "@nestjs/common";
import {
  ApiBadRequestResponse, ApiBearerAuth, ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiProperty,
  ApiServiceUnavailableResponse, ApiTags, ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { IsIn, IsUUID, Matches, MaxLength } from "class-validator";
import type { Request } from "express";
import { logInfo } from "@hamsu/shared";
import { query } from "../db";
import { requireAccountContactCaller } from "../participation/service-caller";
import { emailForAccount, noSmsForTestAccount } from "../sms/test-account-guard";

export type ContactChannel = "email" | "sms";

export class AccountContactDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID() accountId!: string;
  @ApiProperty({ enum: ["email", "sms"] })
  @IsIn(["email", "sms"]) channel!: ContactChannel;
  @ApiProperty({ maxLength: 100, example: "identity.undertaking-due", description: "The template the address is needed for; recorded, never interpreted" })
  @MaxLength(100)
  @Matches(/^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/) purpose!: string;
}

/** `smsAllowed` stands in every answer about a number, `emailAllowed` and `testAccount` in every one about an e-mail address. */
export type AccountContact = {
  channel: ContactChannel; verified: boolean; address: string | null; smsAllowed?: boolean; emailAllowed?: boolean; testAccount?: boolean;
};

/** The address of one open account on one channel. An address that is not verified is not given out. */
export async function accountContact(accountId: string, channel: ContactChannel): Promise<AccountContact | null> {
  const { rows } = await query<{ address: string | null }>(
    `SELECT CASE $2 WHEN 'email' THEN CASE WHEN u.email_verified_at IS NOT NULL THEN u.email END
       ELSE (SELECT m.e164_number FROM mobile_contact m
             WHERE m.user_account_id = u.user_account_id AND m.is_primary AND m.access_verified_at IS NOT NULL
             ORDER BY m.recorded_at DESC LIMIT 1) END AS address
     FROM user_account u
     WHERE u.user_account_id = $1 AND u.status = 'active' AND u.registration_lifecycle IN ('active', 'active_restricted')`,
    [accountId, channel],
  );
  if (!rows[0]) return null;
  const contact = { channel, verified: rows[0].address !== null, address: rows[0].address };
  return channel === "sms"
    ? { ...contact, smsAllowed: !(await noSmsForTestAccount(accountId)) }
    : { ...contact, ...(await emailForAccount(accountId, contact.address)) };
}

/** Internal contract for notification-service. Kong does not route `internal/`. */
@ApiTags("identity-account-contact")
@ApiBearerAuth("mainService")
@Controller("internal/v1/accounts/contact")
export class AccountContactController {
  @Post()
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "The verified e-mail address or mobile number of one account",
    description:
      "For notification-service only, at the moment of sending. One account and one channel in each call. " +
      "The caller neither stores nor logs the address. The read is recorded without it.",
  })
  @ApiOkResponse({
    schema: {
      type: "object", required: ["channel", "verified", "address"],
      properties: {
        channel: { type: "string", enum: ["email", "sms"] },
        verified: { type: "boolean" },
        address: { type: "string", nullable: true, description: "Null exactly when no verified address exists" },
        smsAllowed: { type: "boolean", description: "For sms only: false for a test account (D-362). The caller sends only on true" },
        emailAllowed: { type: "boolean", description: "For email only: false for a test account whose address is not a listed test mailbox. The caller sends only on true" },
        testAccount: { type: "boolean", description: "For email only: a test account (D-362), or one that cannot be told apart from it" },
      },
    },
  })
  @ApiBadRequestResponse({ description: "Another shape than one account, one channel and one purpose" })
  @ApiUnauthorizedResponse({ description: "SERVICE_TOKEN_REJECTED" })
  @ApiForbiddenResponse({ description: "SERVICE_CLIENT_REJECTED" })
  @ApiNotFoundResponse({ description: "ACCOUNT_NOT_AVAILABLE: unknown or closed, without saying which" })
  @ApiServiceUnavailableResponse({ description: "PARTICIPATION_CALLER_UNCONFIGURED, SERVICE_KEYS_UNAVAILABLE" })
  async read(@Req() req: Request, @Body() body: AccountContactDto): Promise<AccountContact> {
    const caller = await requireAccountContactCaller(req.headers.authorization);
    const contact = await accountContact(body.accountId, body.channel);
    logInfo("identity-service", "account_contact_read", {
      caller, accountId: body.accountId, channel: body.channel, purpose: body.purpose,
      outcome: !contact ? "not_available" : contact.verified ? "given" : "not_verified",
    });
    if (!contact) throw new NotFoundException({ code: "ACCOUNT_NOT_AVAILABLE", message: "This account cannot be contacted" });
    return contact;
  }
}
