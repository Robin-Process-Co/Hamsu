import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsEmail, IsString, IsUUID, Matches, MaxLength, MinLength } from "class-validator";
import { IsPlainAddress } from "../validation/mailbox";
import { IsPasswordPolicy } from "../validation/validators";

/** Login start — email + password; OTP challenge follows (user-registration-authentication.md §5.1). */
export class LoginStartDto {
  @ApiProperty({
    description: "Sign-in email (trimmed/lowercased server-side for lookup)",
    example: "user@example.com",
    maxLength: 254,
  })
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({
    description: "Account password (never logged; §4.2 / §5.1)",
    format: "password",
    minLength: 1,
    maxLength: 200,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  password!: string;
}

export class LoginStartResponseDto {
  @ApiProperty({ description: "OTP challenge id for loginComplete / resend" })
  challengeId!: string;

  @ApiProperty({ enum: ["email"], description: "Active challenge delivery method" })
  method!: "email";
}

export class LoginCompleteDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  challengeId!: string;

  @ApiProperty({
    description: "Six-digit OTP (purpose-bound; never logged)",
    pattern: "^\\d{6}$",
    example: "123456",
  })
  @Matches(/^\d{6}$/)
  code!: string;
}

/** @deprecated Prefer AuthenticatedSessionResponseDto — kept for OpenAPI compatibility. */
export class LoginCompleteResponseDto {
  @ApiProperty()
  sessionEstablished!: true;

  @ApiProperty({ format: "uuid" })
  userAccountId!: string;
}

export class ChallengeResendDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  challengeId!: string;
}

export class ChallengeResendResponseDto {
  @ApiProperty()
  accepted!: true;

  @ApiProperty({ format: "uuid", description: "Replacement challenge id" })
  challengeId!: string;
}

export class PasswordRecoveryDto {
  @ApiProperty({ maxLength: 254, example: "user@example.com" })
  @IsEmail()
  @IsPlainAddress()
  @MaxLength(254)
  email!: string;
}

export class AcceptedResponseDto {
  @ApiProperty({ description: "Always true to avoid account enumeration where applicable" })
  accepted!: true;

  @ApiPropertyOptional({
    description: "Present when SMS delivery is deferred (D-121 OPEN)",
  })
  smsDeferred?: true;

  @ApiPropertyOptional({
    description: "Support path when §7.1 verified recovery mobile is unavailable",
  })
  supportPath?: string;
}

export class UsernameRecoveryDto {
  @ApiProperty({
    description:
      "Verified mobile only per product rules (user-registration-authentication.md §7.1)",
    example: "+989121234567",
    minLength: 8,
    maxLength: 20,
  })
  @IsString()
  @MinLength(8)
  @MaxLength(20)
  verifiedMobile!: string;
}

/** Reserved for password reset completion when that endpoint is wired (§7.2). */
export class PasswordResetCompleteDto {
  @ApiProperty({ description: "Single-use reset token (never logged)" })
  @IsString()
  @MinLength(1)
  token!: string;

  @ApiProperty({
    description: "New password meeting §4.2 policy",
    format: "password",
  })
  @IsPasswordPolicy()
  password!: string;
}

/** Shared Nest HTTP error body used by identity controllers. */
export class IdentityErrorBodyDto {
  @ApiProperty({
    description:
      "Machine-oriented error class (exact catalog still DRAFT under D-125). Common values: VALIDATION, DUPLICATE_IDENTIFIER.",
    example: "VALIDATION",
  })
  code!: string;

  @ApiProperty({ description: "Safe, non-enumerating message for clients" })
  message!: string;
}
