import { IsEmail, IsString, IsUUID, Matches, MaxLength, MinLength } from "class-validator";
import { IsPasswordPolicy } from "../validation/validators";

/** Login start — email + password; OTP challenge follows. */
export class LoginStartDto {
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  password!: string;
}

export class LoginCompleteDto {
  @IsUUID()
  challengeId!: string;

  @Matches(/^\d{6}$/)
  code!: string;
}

export class ChallengeResendDto {
  @IsUUID()
  challengeId!: string;
}

export class PasswordRecoveryDto {
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

export class UsernameRecoveryDto {
  /** Verified mobile only per product rules; format checked when Iranian. */
  @IsString()
  @MinLength(8)
  @MaxLength(20)
  verifiedMobile!: string;
}

/** Reserved for password reset completion when that endpoint is wired. */
export class PasswordResetCompleteDto {
  @IsString()
  @MinLength(1)
  token!: string;

  @IsPasswordPolicy()
  password!: string;
}
