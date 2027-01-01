import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import { latinDigitsTransform } from "../validation/iran";
import {
  Equals,
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { IsPlainAddress } from "../validation/mailbox";
import { IsCountryCode, IsIranianMobile, IsIranianNationalId, IsPasswordPolicy, IsPastIsoDate } from "../validation/validators";
import { COMPANY_TYPES, REGISTRATION_NUMBER_PATTERN, type CompanyType } from "../validation/legal-entity";

/**
 * Start registration body — dual-validated with PWA Zod/Formik.
 * Iranian national ID / mobile required only for Iranian individual category
 * (user-registration-authentication.md §2–§4).
 */
export class StartRegistrationDto {
  @ApiProperty({ enum: ["individual", "legal_entity"] })
  @IsIn(["individual", "legal_entity"])
  category!: "individual" | "legal_entity";

  @ApiPropertyOptional({
    enum: ["iranian", "non_iranian"],
    description: "Required when category is individual",
  })
  @ValidateIf((o: StartRegistrationDto) => o.category === "individual")
  @IsIn(["iranian", "non_iranian"])
  individualOrigin?: "iranian" | "non_iranian";

  @ApiProperty({ maxLength: 254, example: "user@example.com" })
  @IsEmail()
  @IsPlainAddress()
  @MaxLength(254)
  email!: string;

  @ApiProperty({
    description: "Must be true; terms acceptance gate (§2.5)",
    example: true,
  })
  @IsBoolean()
  @Equals(true)
  termsAccepted!: boolean;

  @ApiPropertyOptional({
    description: "Version of the terms that was shown (§2.5). Without the version in force: 409 LEGAL_TEXT_CHANGED",
    example: "1",
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  termsVersion?: string;

  @ApiPropertyOptional({
    description: "Version of the privacy policy that was shown (§2.5), as for the terms",
    example: "1",
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  privacyVersion?: string;

  @ApiPropertyOptional({ enum: ["fa", "en"], description: "The language in which both texts were shown; required together with the versions" })
  @IsOptional()
  @IsIn(["fa", "en"])
  legalLanguage?: "fa" | "en";

  @ApiPropertyOptional({ type: Boolean, description: "true when the test texts of register/texts were shown (Test/Stage, D-362). Left out counts as false; if it does not fit the server: 409 LEGAL_TEXT_CHANGED" })
  @IsOptional()
  // Not typed as a boolean: the application's pipe would turn every word into `true`.
  @IsBoolean()
  testTexts?: unknown;

  @ApiPropertyOptional({ maxLength: 100 })
  @ValidateIf(
    (o: StartRegistrationDto) =>
      o.category === "individual" && o.individualOrigin === "iranian",
  )
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  firstName?: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @ValidateIf(
    (o: StartRegistrationDto) =>
      o.category === "individual" && o.individualOrigin === "iranian",
  )
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  lastName?: string;

  @ApiPropertyOptional({
    description: "Iranian national ID (کد ملی) — 10 digits + checksum",
    example: "0013542419",
  })
  @ValidateIf(
    (o: StartRegistrationDto) =>
      o.category === "individual" && o.individualOrigin === "iranian",
  )
  @Transform(latinDigitsTransform)
  @IsIranianNationalId()
  nationalId?: string;

  @ApiPropertyOptional({
    description: "Iranian mobile (09… / +98…); normalized to E.164 server-side",
    example: "09121234567",
  })
  @ValidateIf(
    (o: StartRegistrationDto) =>
      o.category === "individual" && o.individualOrigin === "iranian",
  )
  @Transform(latinDigitsTransform)
  @IsIranianMobile()
  mobile?: string;

  @ApiPropertyOptional({
    description: "Non-Iranian individual nationality, ISO 3166-1 alpha-2 (not IR)",
    example: "AE",
  })
  @ValidateIf(
    (o: StartRegistrationDto) =>
      o.category === "individual" && o.individualOrigin === "non_iranian",
  )
  @IsCountryCode({ exclude: ["IR"] })
  nationality?: string;

  /* Legal entity: structured registration minimum (D-123 amendment 2026-12-22, TASK 13C). */

  @ApiPropertyOptional({ maxLength: 200, description: "Registered legal name" })
  @ValidateIf((o: StartRegistrationDto) => o.category === "legal_entity")
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  legalName?: string;

  @ApiPropertyOptional({ description: "Country of incorporation, ISO 3166-1 alpha-2", example: "IR" })
  @ValidateIf((o: StartRegistrationDto) => o.category === "legal_entity")
  @IsCountryCode()
  countryOfIncorporation?: string;

  @ApiPropertyOptional({ enum: COMPANY_TYPES, description: "Legal form; `other` needs companyTypeOther" })
  @ValidateIf((o: StartRegistrationDto) => o.category === "legal_entity")
  @IsIn(COMPANY_TYPES as unknown as string[])
  companyType?: CompanyType;

  @ApiPropertyOptional({ maxLength: 100, description: "Required when companyType is `other`" })
  @ValidateIf((o: StartRegistrationDto) => o.category === "legal_entity" && o.companyType === "other")
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  companyTypeOther?: string;

  @ApiPropertyOptional({ maxLength: 50, description: "Registration number as printed; Persian digits are accepted" })
  @ValidateIf((o: StartRegistrationDto) => o.category === "legal_entity")
  @Transform(latinDigitsTransform)
  @Matches(REGISTRATION_NUMBER_PATTERN)
  registrationNumber?: string;

  @ApiPropertyOptional({ format: "date", description: "Registration date (Gregorian YYYY-MM-DD), optional" })
  @ValidateIf((o: StartRegistrationDto) => o.category === "legal_entity" && o.registrationDate !== undefined && o.registrationDate !== "")
  @IsPastIsoDate()
  registrationDate?: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @ValidateIf((o: StartRegistrationDto) => o.category === "legal_entity")
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  ceoFirstName?: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @ValidateIf((o: StartRegistrationDto) => o.category === "legal_entity")
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  ceoLastName?: string;

  @ApiPropertyOptional({ description: "CEO nationality, ISO 3166-1 alpha-2; independent of the company's country", example: "IR" })
  @ValidateIf((o: StartRegistrationDto) => o.category === "legal_entity")
  @IsCountryCode()
  ceoNationality?: string;
}

export class RegistrationTextsDto {
  @ApiProperty({ maxLength: 254, example: "user@example.com" })
  @IsEmail()
  @IsPlainAddress()
  @MaxLength(254)
  email!: string;
}

export class StartRegistrationResponseDto {
  @ApiProperty({ format: "uuid" })
  registrationRequestId!: string;

  @ApiProperty({
    format: "uuid",
    description: "Registration email OTP challenge id for resend (§5.2)",
  })
  challengeId!: string;
}

export class VerifyRegistrationEmailOtpDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  registrationRequestId!: string;

  @ApiProperty({ pattern: "^\\d{6}$", example: "123456" })
  @Matches(/^\d{6}$/)
  code!: string;
}

export class VerifyRegistrationEmailOtpResponseDto {
  @ApiProperty()
  emailVerified!: true;

  @ApiProperty({
    description:
      "True only when a secure channel stored the password continuation cookie. The token itself is not returned.",
  })
  continuationIssued!: boolean;
}

export class SetRegistrationPasswordDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  registrationRequestId!: string;

  @ApiProperty({
    description: "Password meeting §4.2 (min 8; upper, lower, digit, symbol)",
    format: "password",
  })
  @IsPasswordPolicy()
  password!: string;
}

export class DuplicateRecoveryDto {
  @ApiProperty({ example: "/auth/recover/password" })
  passwordRecoveryPath!: string;

  @ApiProperty({ example: "/auth/recover/username" })
  usernameRecoveryPath!: string;

  @ApiProperty({ example: "duplicateRedirectRecovery" })
  messageKey!: string;
}

export class DuplicateIdentifierErrorDto {
  @ApiProperty({ example: "DUPLICATE_IDENTIFIER" })
  code!: string;

  @ApiProperty()
  message!: string;

  @ApiProperty({ enum: ["email", "nationalId", "mobile"] })
  field!: string;

  @ApiProperty({ type: DuplicateRecoveryDto })
  recovery!: DuplicateRecoveryDto;
}

/** Nest needs nested metadata for future composite bodies. */
export class RegistrationEnvelopeDto {
  @ApiPropertyOptional({ type: () => StartRegistrationDto })
  @ValidateNested()
  @Type(() => StartRegistrationDto)
  @IsOptional()
  start?: StartRegistrationDto;
}
