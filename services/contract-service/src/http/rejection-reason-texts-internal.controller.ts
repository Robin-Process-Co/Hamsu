import { Body, Controller, Get, Headers, Param, Put } from "@nestjs/common";
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiProperty, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { HeaderBag } from "@hamsu/shared";
import { authorizeSuperAdmin } from "../infra/admin-command";
import { enterReasonText, readReasonTexts } from "../payment/rejection-reason-text";

/** Described for OpenAPI only: this service has no validation pipe, and `enterReasonText` checks every field. */
export class EnterReasonTextDto {
  @ApiProperty({ type: String, nullable: true, description: "Persian text, 1 to 500 characters; null returns this language to the text of the page." })
  fa!: unknown;

  @ApiProperty({ type: String, nullable: true, description: "English text, 1 to 500 characters; null returns this language to the text of the page." })
  en!: unknown;

  @ApiProperty({ type: Number, nullable: true, description: "The version number last read for this reason; null when none existed." })
  expectedVersionNo!: unknown;
}

export class ReasonTextVersionDto {
  @ApiProperty({ description: "Number of the version; they rise by entry, over all reasons." })
  versionNo!: number;

  @ApiProperty({ type: String, nullable: true, description: "Persian text, or null: the page shows its own." })
  fa!: string | null;

  @ApiProperty({ type: String, nullable: true, description: "English text, or null: the page shows its own." })
  en!: string | null;

  @ApiProperty({ description: "Subject of the operator token that entered it." })
  enteredBy!: string;

  @ApiProperty({ format: "date-time" })
  enteredAt!: string;
}

export class ReasonTextsOfCodeDto {
  @ApiProperty({ description: "One of the standard rejection reasons." })
  code!: string;

  @ApiProperty({ type: ReasonTextVersionDto, nullable: true, description: "The newest version; null when none was entered." })
  inForce!: ReasonTextVersionDto | null;

  @ApiProperty({ type: [ReasonTextVersionDto], description: "The newest 50 versions of this reason, newest first." })
  versions!: ReasonTextVersionDto[];
}

export class ReasonTextsDto {
  @ApiProperty({ type: [ReasonTextsOfCodeDto], description: "One item for every reason of the list." })
  items!: ReasonTextsOfCodeDto[];
}

const UNAUTHENTICATED = "COMMAND_AUTH_REQUIRED or OPERATOR_TOKEN_INVALID: no valid client token or operator token for the audience of this route";
const NOT_ALLOWED = "SUPER_ADMIN_ONLY: the operator token does not carry the Super Admin role; OPERATOR_MISMATCH: an operator was stated who is not the one of the operator token; COMMAND_CLIENT_REJECTED: the client is not a client of this audience";
const UNCONFIGURED = "ADMIN_COMMAND_UNCONFIGURED while the Admin clients of this service are not configured: nothing is read or stored; SIGNING_KEYS_STALE: the keys that prove an operator token are missing or too old, so no operator can be verified";

/**
 * Texts of the standard rejection reasons, entered in the Admin panel (D-363 item 5). Internal
 * network only; Kong routes nothing here. Super Admin only, proven by the realm role inside the
 * verified operator token: no Permission Catalog key, and `X-Admin-Permission` is not read. The
 * operator recorded with a version is the subject of that token; the body cannot name one.
 */
@ApiTags("internal-finance")
@ApiBearerAuth("bearer")
@Controller("internal/finance/payments/rejection-reason-texts")
export class InternalRejectionReasonTextsController {
  @Get()
  @ApiOperation({ operationId: "readRejectionReasonTexts", summary: "The entered texts of the standard rejection reasons with their versions (Super Admin only)", description: "Audience: internal (hamsu-contract-finance-read). 200 { items: [{ code, inForce, versions[] }] } for every reason of the list, the newest 50 versions of each; inForce null: no text was entered and the page shows its own. 403 SUPER_ADMIN_ONLY." })
  @ApiOkResponse({ type: ReasonTextsDto })
  @ApiResponse({ status: 401, description: UNAUTHENTICATED })
  @ApiResponse({ status: 403, description: NOT_ALLOWED })
  @ApiResponse({ status: 503, description: UNCONFIGURED })
  async read(@Headers() headers: HeaderBag) {
    await authorizeSuperAdmin(headers, "rejection_reason_text.read", "read");
    return { items: await readReasonTexts() };
  }

  @Put(":code")
  @ApiOperation({ operationId: "enterRejectionReasonText", summary: "Enter a new version of the text of one rejection reason (Super Admin only)", description: "Audience: internal (hamsu-contract-command). Needs a new operator token, used once. Body { fa, en, expectedVersionNo }; null for a language returns it to the text of the page. 400 REASON_TEXT_INVALID or VALIDATION_FAILED; 409 REASON_TEXT_CHANGED when another version is in force than expectedVersionNo (after the operator token was used: a retry needs a new one). 403 SUPER_ADMIN_ONLY." })
  @ApiOkResponse({ type: ReasonTextVersionDto, description: "The version that was stored and is now in force for this reason." })
  @ApiResponse({ status: 400, description: "REASON_TEXT_INVALID or VALIDATION_FAILED: the code is not a standard reason, or a field is not as described" })
  @ApiResponse({ status: 401, description: UNAUTHENTICATED })
  @ApiResponse({ status: 403, description: NOT_ALLOWED })
  @ApiResponse({ status: 409, description: "OPERATOR_TOKEN_REPLAYED: this operator token was already used; REASON_TEXT_CHANGED: another version is in force than expectedVersionNo, nothing was changed" })
  @ApiResponse({ status: 503, description: UNCONFIGURED })
  async enter(@Headers() headers: HeaderBag, @Param("code") code: string, @Body() body: EnterReasonTextDto) {
    const caller = await authorizeSuperAdmin(headers, "rejection_reason_text.enter", "sensitive");
    return enterReasonText(caller.operatorId, code, body ?? {});
  }
}
