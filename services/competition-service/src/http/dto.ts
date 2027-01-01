import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsInt, IsOptional, IsString, IsUUID, Matches, MaxLength, Min, MinLength } from "class-validator";

/** Money and quantities travel as decimal strings; binary floating point is never used. */
export const DECIMAL_PATTERN = /^\d{1,30}(\.\d{1,18})?$/;

export class SubmitOfferDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  opportunityId!: string;

  @ApiProperty({ example: "125000", description: "Unit price as a decimal string in the transaction currency." })
  @IsString()
  @Matches(DECIMAL_PATTERN)
  unitPrice!: string;

  @ApiProperty({ example: "40", description: "Requested or offered quantity as a decimal string." })
  @IsString()
  @Matches(DECIMAL_PATTERN)
  quantity!: string;

  @ApiPropertyOptional({
    deprecated: true,
    description: "Accept only the full offered quantity (divisible opportunities). Obsolete under rule versions with "
      + "full-offer allocation (Decision D-245): every offer is whole there, and `false` is refused.",
  })
  @IsOptional()
  @IsBoolean()
  allOrNothing?: boolean;

  @ApiPropertyOptional({
    nullable: true, deprecated: true,
    description: "Smallest partial quantity the participant accepts. Obsolete under rule versions with full-offer "
      + "allocation (Decision D-245): a value is refused there with PARTIAL_ACCEPTANCE_NOT_ALLOWED.",
  })
  @IsOptional()
  @IsString()
  @Matches(DECIMAL_PATTERN)
  minAcceptableQuantity?: string | null;

  @ApiProperty({ description: "Version of the published competition rules the participant accepted." })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  acceptedRuleVersion!: string;
}

export class OpportunityRefDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  opportunityId!: string;
}

export class ConfigureAutoBidDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  opportunityId!: string;

  @ApiProperty({ description: "Buy ceiling (auction) or sell floor (tender), decimal string." })
  @IsString()
  @Matches(DECIMAL_PATTERN)
  limitPrice!: string;

  @ApiPropertyOptional({
    description: "Whole seconds between checks; the published default applies when omitted. Not below the published minimum; there is no maximum (Decision D-158).",
    minimum: 1,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  intervalSeconds?: number;
}

export class InvalidateOfferDto {
  @ApiProperty({ description: "Documented exceptional circumstance (competition-rules.md §15.2)." })
  @IsString()
  @MinLength(3)
  @MaxLength(2000)
  reason!: string;

  @ApiProperty({ description: "Recorded impact on the calculation." })
  @IsString()
  @MinLength(3)
  @MaxLength(2000)
  calculationImpact!: string;
}

export class ErrorDto {
  @ApiProperty({ example: "WINDOW_CLOSED" })
  code!: string;

  @ApiProperty()
  message!: string;
}

/** What a payer reads of its own invoice (Decision D-179). Nothing here identifies an operator, a reason or a confirmation. */
export class PayerInvoiceDto {
  @ApiProperty({ format: "uuid" }) invoiceId!: string;
  @ApiProperty({ example: "INV-1405-000001", description: "Internal reference (D-180); grants no access" }) invoiceNumber!: string;
  @ApiProperty({ format: "uuid" }) allocationId!: string;
  @ApiProperty({ format: "uuid" }) opportunityId!: string;
  @ApiProperty({ type: String, nullable: true, description: "Title recorded at publication; null when none was recorded" }) opportunityTitle!: string | null;
  @ApiProperty({ enum: ["organizer", "winning_participant"] }) liableSide!: string;
  @ApiProperty({ enum: ["IRR"] }) currency!: string;
  @ApiProperty({ example: "60000", description: "Decimal string" }) feeBasisAmount!: string;
  @ApiProperty({ example: "600", description: "Decimal string" }) feeAmount!: string;
  @ApiProperty({ example: "1", description: "Decimal string" }) feeRatePercent!: string;
  @ApiProperty({ enum: ["fixed", "tiered"] }) tariffModel!: string;
  @ApiProperty({ enum: ["issued", "debt_posted", "partially_paid", "settled", "voided"], description: "partially_paid exists for historical records only" }) status!: string;
  @ApiProperty({ description: "True for a test invoice of a listed test account (D-362 item 4): shown as a test, no real obligation" }) syntheticTest!: boolean;
  @ApiProperty() outstanding!: boolean;
  @ApiProperty({ example: "600", description: "Decimal string; the whole fee while unpaid, otherwise 0" }) outstandingAmount!: string;
  @ApiProperty({ format: "date-time" }) issuedAt!: string;
  @ApiProperty({ type: String, format: "date-time", nullable: true }) settledAt!: string | null;
  @ApiProperty({ type: String, nullable: true, description: "payment_confirmation_withdrawn while unpaid after a withdrawal; otherwise null" }) statusNotice!: string | null;
}

export class PayerInvoiceListDto {
  @ApiProperty({ type: [PayerInvoiceDto] }) items!: PayerInvoiceDto[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}

export class PayerConfirmationDto {
  @ApiProperty({ example: 1, description: "Position among the invoice's confirmations; not an identifier" }) sequence!: number;
  @ApiProperty({ type: String, format: "date-time", nullable: true }) paidAt!: string | null;
  @ApiProperty({ format: "date-time" }) confirmedAt!: string;
  @ApiProperty({ enum: ["standing", "withdrawn"] }) state!: string;
  @ApiProperty({ type: String, format: "date-time", nullable: true }) withdrawnAt!: string | null;
}

export class PayerInvoiceHistoryDto {
  @ApiProperty() previousStatus!: string;
  @ApiProperty() resultingStatus!: string;
  @ApiProperty({ example: "payment_confirmed" }) cause!: string;
  @ApiProperty({ type: Number, nullable: true }) confirmationSequence!: number | null;
  @ApiProperty({ format: "date-time" }) recordedAt!: string;
}

export class PayerInvoiceDetailDto extends PayerInvoiceDto {
  @ApiProperty({ type: [PayerConfirmationDto] }) confirmations!: PayerConfirmationDto[];
  @ApiProperty({ type: [PayerInvoiceHistoryDto] }) history!: PayerInvoiceHistoryDto[];
}

