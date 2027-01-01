import { Body, Controller, Get, Headers, Put } from "@nestjs/common";
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiProperty, ApiResponse, ApiTags } from "@nestjs/swagger";
import { Allow } from "class-validator";
import { enterFeeAccountText, readFeeAccountTextVersions } from "../competition/fee-account-text";
import { authorizeFinanceSuperAdmin } from "../infra/admin-command";
import { syntheticOnly } from "../infra/synthetic-only";

type HeaderBag = Record<string, string | string[] | undefined>;

export class EnterFeeAccountTextDto {
  @ApiProperty({ type: String, nullable: true, description: "1 to 2000 characters, line breaks allowed, no control or invisible formatting characters (ZWNJ allowed); null takes the text away." })
  @Allow()
  text!: unknown;

  @ApiProperty({ description: "true: invented test text that names no real account. Required to be true where only test accounts may act, refused in production." })
  @Allow()
  testContent!: unknown;

  @ApiProperty({ type: Number, nullable: true, description: "The version number last read; null when none existed." })
  @Allow()
  expectedVersionNo!: unknown;
}

export class FeeAccountTextVersionDto {
  @ApiProperty()
  versionNo!: number;

  @ApiProperty({ type: String, nullable: true, description: "The text, or null: this version took the text away." })
  text!: string | null;

  @ApiProperty({ description: "true: entered as invented test text that names no real account." })
  testContent!: boolean;

  @ApiProperty({ description: "Subject of the operator token that entered it." })
  enteredBy!: string;

  @ApiProperty({ format: "date-time" })
  enteredAt!: string;
}

export class FeeAccountTextDto {
  @ApiProperty({ type: FeeAccountTextVersionDto, nullable: true, description: "The newest version; null when none was entered." })
  inForce!: FeeAccountTextVersionDto | null;

  @ApiProperty({ type: [FeeAccountTextVersionDto], description: "The newest 50 versions, newest first." })
  versions!: FeeAccountTextVersionDto[];

  @ApiProperty({ description: "true where only invented test content is accepted and shown." })
  testContentOnly!: boolean;
}

const UNAUTHENTICATED = "COMMAND_AUTH_REQUIRED or OPERATOR_TOKEN_INVALID: no valid client token or operator token for the finance command audience";
const NOT_ALLOWED = "SUPER_ADMIN_ONLY: the operator token does not carry the Super Admin role; OPERATOR_MISMATCH: an operator was stated who is not the one of the operator token; COMMAND_CLIENT_REJECTED: the client is not the finance command client";
const DISABLED = "FINANCIAL_COMMAND_DISABLED while the finance command client is not configured: nothing is read or stored; SIGNING_KEYS_STALE: the keys that prove an operator token are missing or too old, so no operator can be verified";

/**
 * The text that tells a payer where the platform fee is paid. Internal network only; Kong routes
 * nothing here. Super Admin only, on the client and audience of the finance commands
 * (`authorizeFinanceSuperAdmin`): no Permission Catalog key, no new grant. The operator recorded
 * with a version is the subject of the verified operator token; the body cannot name one.
 */
@ApiTags("internal-finance")
@ApiBearerAuth("bearer")
@Controller("internal/finance/fee-account-text")
export class InternalFeeAccountTextController {
  @Get()
  @ApiOperation({ operationId: "readFeeAccountText", summary: "The fee account text in force and its earlier versions (Super Admin only)", description: "Audience: internal (hamsu-competition-finance-command). 200 { inForce, versions[], testContentOnly }; testContentOnly says that only invented test content is accepted and shown here. 503 FINANCIAL_COMMAND_DISABLED while the command client is not configured." })
  @ApiOkResponse({ type: FeeAccountTextDto })
  @ApiResponse({ status: 401, description: UNAUTHENTICATED })
  @ApiResponse({ status: 403, description: NOT_ALLOWED })
  @ApiResponse({ status: 503, description: DISABLED })
  async read(@Headers() headers: HeaderBag) {
    await authorizeFinanceSuperAdmin(headers, "fee_account_text.read", "read");
    return { ...(await readFeeAccountTextVersions()), testContentOnly: syntheticOnly() };
  }

  @Put()
  @ApiOperation({ operationId: "enterFeeAccountText", summary: "Enter a new version of the fee account text (Super Admin only)", description: "Audience: internal (hamsu-competition-finance-command). Needs a new operator token, used once. 400 FEE_ACCOUNT_TEXT_INVALID or VALIDATION_FAILED; 409 FEE_ACCOUNT_TEST_CONTENT_REQUIRED where only test accounts may act and testContent is not true; 409 FEE_ACCOUNT_TEST_CONTENT_REFUSED in production for test content; 409 FEE_ACCOUNT_TEXT_CHANGED when another version is in force than expectedVersionNo. The refusals come after the operator token was used: a retry needs a new one. 503 FINANCIAL_COMMAND_DISABLED while the command client is not configured." })
  @ApiOkResponse({ type: FeeAccountTextVersionDto, description: "The version that was stored and is now in force." })
  @ApiResponse({ status: 400, description: "FEE_ACCOUNT_TEXT_INVALID or VALIDATION_FAILED: a field is not as described" })
  @ApiResponse({ status: 401, description: UNAUTHENTICATED })
  @ApiResponse({ status: 403, description: NOT_ALLOWED })
  @ApiResponse({ status: 409, description: "OPERATOR_TOKEN_REPLAYED; FEE_ACCOUNT_TEST_CONTENT_REQUIRED; FEE_ACCOUNT_TEST_CONTENT_REFUSED; FEE_ACCOUNT_TEXT_CHANGED: nothing was changed" })
  @ApiResponse({ status: 503, description: DISABLED })
  async enter(@Headers() headers: HeaderBag, @Body() body: EnterFeeAccountTextDto) {
    const caller = await authorizeFinanceSuperAdmin(headers, "fee_account_text.enter", "sensitive");
    return enterFeeAccountText(caller.operatorId, body ?? {});
  }
}
