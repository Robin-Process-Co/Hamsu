import { Type } from "class-transformer";
import {
  Equals,
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { IsIranianMobile, IsIranianNationalId, IsPasswordPolicy } from "../validation/validators";

/**
 * Start registration body — dual-validated with PWA Zod/Formik.
 * Iranian national ID / mobile required only for Iranian individual category.
 */
export class StartRegistrationDto {
  @IsIn(["individual", "legal_entity"])
  category!: "individual" | "legal_entity";

  @ValidateIf((o: StartRegistrationDto) => o.category === "individual")
  @IsIn(["iranian", "non_iranian"])
  individualOrigin?: "iranian" | "non_iranian";

  @IsEmail()
  @MaxLength(254)
  email!: string;

  @IsBoolean()
  @Equals(true)
  termsAccepted!: boolean;

  @ValidateIf(
    (o: StartRegistrationDto) =>
      o.category === "individual" && o.individualOrigin === "iranian",
  )
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  firstName?: string;

  @ValidateIf(
    (o: StartRegistrationDto) =>
      o.category === "individual" && o.individualOrigin === "iranian",
  )
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  lastName?: string;

  @ValidateIf(
    (o: StartRegistrationDto) =>
      o.category === "individual" && o.individualOrigin === "iranian",
  )
  @IsIranianNationalId()
  nationalId?: string;

  @ValidateIf(
    (o: StartRegistrationDto) =>
      o.category === "individual" && o.individualOrigin === "iranian",
  )
  @IsIranianMobile()
  mobile?: string;

  @ValidateIf(
    (o: StartRegistrationDto) =>
      o.category === "individual" && o.individualOrigin === "non_iranian",
  )
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  nationality?: string;

  @ValidateIf((o: StartRegistrationDto) => o.category === "legal_entity")
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  legalName?: string;

  @ValidateIf((o: StartRegistrationDto) => o.category === "legal_entity")
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  countryOfIncorporation?: string;

  @ValidateIf((o: StartRegistrationDto) => o.category === "legal_entity")
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  companyRegistrationInfo?: string;

  @ValidateIf((o: StartRegistrationDto) => o.category === "legal_entity")
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  ceoFullName?: string;

  @ValidateIf((o: StartRegistrationDto) => o.category === "legal_entity")
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  ceoIdentityInfo?: string;
}

export class VerifyRegistrationEmailOtpDto {
  @IsUUID()
  registrationRequestId!: string;

  @Matches(/^\d{6}$/)
  code!: string;
}

export class SetRegistrationPasswordDto {
  @IsUUID()
  registrationRequestId!: string;

  @IsPasswordPolicy()
  password!: string;
}

/** Nest needs nested metadata for future composite bodies. */
export class RegistrationEnvelopeDto {
  @ValidateNested()
  @Type(() => StartRegistrationDto)
  @IsOptional()
  start?: StartRegistrationDto;
}
