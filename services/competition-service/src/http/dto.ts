import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from "class-validator";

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

  @ApiPropertyOptional({ description: "Accept only the full offered quantity (divisible opportunities)." })
  @IsOptional()
  @IsBoolean()
  allOrNothing?: boolean;

  @ApiPropertyOptional({ nullable: true, description: "Smallest partial quantity the participant accepts." })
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

  @ApiPropertyOptional({ description: "Seconds between checks; the published default applies when omitted." })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(86400)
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
