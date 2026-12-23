import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsOptional, IsString, MaxLength, MinLength } from "class-validator";

const DECIMAL = { type: String, example: "1500.5", description: "Decimal string; never a binary float." };

/**
 * Organizer-editable terms. Only fields defined by competition-rules.md §3 and
 * opportunity-publishing.md are accepted, with the product, specification and delivery
 * fields of Decisions D-146 and D-147. Attachments are separate resources (D-148).
 *
 * Field-level validation is done by the service so that every problem is reported with
 * its field name; this class documents the contract.
 */
export class OpportunityDraftDto {
  @ApiPropertyOptional({ maxLength: 200 }) title?: string | null;
  @ApiPropertyOptional({ format: "uuid", description: "Catalog category; required to submit (D-146)." }) categoryId?: string | null;
  @ApiPropertyOptional({ format: "uuid", description: "A product of that category." }) productId?: string | null;
  @ApiPropertyOptional({
    type: Object,
    description: "Attribute values keyed by attribute key, checked against the category's published template.",
  })
  specifications?: Record<string, unknown>;
  @ApiPropertyOptional({
    type: [Object],
    description: "Documents this opportunity asks for besides the template's: { key, labelFa, labelEn, party, required }.",
  })
  documentRequirements?: unknown[];
  @ApiPropertyOptional() packagingCode?: string | null;
  @ApiPropertyOptional({ maxLength: 300 }) standardReference?: string | null;
  @ApiPropertyOptional({ maxLength: 200, description: "Organizer- and Admin-only (D-147)." }) producer?: string | null;
  @ApiPropertyOptional({ enum: ["domestic", "international"] }) deliveryScope?: "domestic" | "international" | null;
  @ApiPropertyOptional() deliveryBasisCode?: string | null;
  @ApiPropertyOptional({ maxLength: 100 }) deliveryCountry?: string | null;
  @ApiPropertyOptional({ maxLength: 100 }) deliveryProvince?: string | null;
  @ApiPropertyOptional({ maxLength: 100 }) deliveryCity?: string | null;
  @ApiPropertyOptional({ maxLength: 500, description: "Precise location; organizer- and Admin-only (D-147)." })
  deliveryLocation?: string | null;
  @ApiPropertyOptional({ format: "date" }) deliveryStart?: string | null;
  @ApiPropertyOptional({ format: "date" }) deliveryEnd?: string | null;
  @ApiPropertyOptional() partialDeliveryAllowed?: boolean | null;
  @ApiPropertyOptional({ maxLength: 2000 }) inspectionRequirements?: string | null;
  @ApiPropertyOptional({ maxLength: 2000 }) qualityCertificates?: string | null;
  @ApiPropertyOptional({ maxLength: 2000, description: "Informational only (D-147)." }) goodsPaymentTerms?: string | null;
  @ApiPropertyOptional({ enum: ["auction", "tender"] }) mode?: "auction" | "tender" | null;
  @ApiPropertyOptional() divisible?: boolean;
  @ApiPropertyOptional({ description: "From the Admin allowlist (D-016 / D-036). Required on create." })
  transactionCurrency?: string;
  @ApiPropertyOptional() priceUnit?: string | null;
  @ApiPropertyOptional() quantityUnit?: string | null;
  @ApiPropertyOptional({ ...DECIMAL, description: "Qcap. Required on create." }) quantityCap?: string;
  @ApiPropertyOptional(DECIMAL) minimumQuantity?: string | null;
  @ApiPropertyOptional(DECIMAL) quantityStep?: string | null;
  @ApiPropertyOptional(DECIMAL) basePrice?: string | null;
  @ApiPropertyOptional(DECIMAL) priceStep?: string | null;
  @ApiPropertyOptional({ ...DECIMAL, description: "Auction only." }) maxPriceStep?: string | null;
  @ApiPropertyOptional({ ...DECIMAL, description: "Wp; Wp + Wq = 100." }) priceWeight?: string | null;
  @ApiPropertyOptional({ ...DECIMAL, description: "Wq; Wp + Wq = 100." }) quantityWeight?: string | null;
  @ApiPropertyOptional(DECIMAL) minAllocationQuantity?: string | null;
  @ApiPropertyOptional(DECIMAL) minTotalAllocation?: string | null;
  @ApiPropertyOptional({ type: Number, minimum: 1 }) maxWinnerCount?: number | null;
  @ApiPropertyOptional() fullCompletionRequired?: boolean;
  @ApiPropertyOptional({ description: "Automatic Extension for remaining quantity (D-008–D-010)." })
  automaticExtensionEnabled?: boolean;
  @ApiPropertyOptional({ format: "date-time" }) startTime?: string | null;
  @ApiPropertyOptional({ format: "date-time" }) endTime?: string | null;
  @ApiPropertyOptional({ format: "date-time" }) withdrawalDeadline?: string | null;
}

export class CancelDto {
  @ApiPropertyOptional({ description: "Required after publication (D-024)." })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  reason?: string;
}

export class ReasonDto {
  @ApiProperty({ minLength: 3, maxLength: 2000 })
  @IsString()
  @MinLength(3)
  @MaxLength(2000)
  reason!: string;
}

export class ErrorDto {
  @ApiProperty({ example: "START_TOO_SOON" }) code!: string;
  @ApiProperty() message!: string;
}
