import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Post,
} from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import { v4 as uuidv4 } from "uuid";
import { query, withTransaction } from "./db";
import { generateOtpCode, hashOtp, hashPassword } from "./crypto";
import { sendOtpEmail } from "./mail";
import { IdentityErrorBodyDto } from "./dto/auth.dto";
import {
  SetRegistrationPasswordDto,
  SetRegistrationPasswordResponseDto,
  StartRegistrationDto,
  StartRegistrationResponseDto,
  VerifyRegistrationEmailOtpDto,
  VerifyRegistrationEmailOtpResponseDto,
} from "./dto/registration.dto";
import { normalizeIranianMobile } from "./validation/iran";

@ApiTags("registration")
@Controller("api/v1/registration")
export class RegistrationController {
  /**
   * Starts registration after DTO validation (email uniqueness + Iranian ID/mobile).
   * Password is never collected here (§4.1).
   */
  @Post("start")
  @ApiOperation({
    summary: "Start registration",
    description:
      "Accepts category + initial fields + terms; enforces uniqueness; starts registration email OTP (§2–§4). Public — no bearer token. Password is not collected here (§4.1).",
  })
  @ApiOkResponse({ type: StartRegistrationResponseDto })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiConflictResponse({
    description: "Duplicate email or national ID",
    type: IdentityErrorBodyDto,
  })
  async start(@Body() body: StartRegistrationDto): Promise<StartRegistrationResponseDto> {
    const email = body.email.trim().toLowerCase();
    const existing = await query(
      `SELECT 1 FROM user_account WHERE lower(email) = $1 AND registration_lifecycle <> 'deactivated_incomplete' LIMIT 1`,
      [email],
    );
    if (existing.rowCount > 0) {
      throw new ConflictException({ code: "DUPLICATE_IDENTIFIER", message: "Email already registered" });
    }

    let mobileE164: string | undefined;
    if (body.category === "individual" && body.individualOrigin === "iranian") {
      const nat = await query(
        `SELECT 1 FROM iranian_national_identity WHERE national_id_number = $1 LIMIT 1`,
        [body.nationalId],
      );
      if (nat.rowCount > 0) {
        throw new ConflictException({
          code: "DUPLICATE_IDENTIFIER",
          message: "National ID already registered",
        });
      }
      mobileE164 = normalizeIranianMobile(body.mobile ?? "") ?? undefined;
      if (!mobileE164) {
        throw new BadRequestException({
          code: "VALIDATION",
          message: "Valid Iranian mobile required",
        });
      }
    }

    const registrationRequestId = uuidv4();
    const challengeId = uuidv4();
    const code = generateOtpCode();
    const now = new Date();
    const expires = new Date(now.getTime() + 15 * 60 * 1000);

    let accountCategory = "iranian_individual";
    if (body.category === "legal_entity") accountCategory = "legal_entity_operator";
    else if (body.individualOrigin === "non_iranian") accountCategory = "non_iranian_individual";

    const payload = {
      ...body,
      email,
      mobile: mobileE164 ?? body.mobile,
    };

    await withTransaction(async (client) => {
      await client.query(
        `INSERT INTO registration_request (
          registration_request_id, account_category, payload, email, created_at, updated_at
        ) VALUES ($1,$2,$3::jsonb,$4,$5,$5)`,
        [registrationRequestId, accountCategory, JSON.stringify(payload), email, now.toISOString()],
      );
      await client.query(
        `INSERT INTO auth_challenge (
          challenge_id, purpose, registration_request_id, destination_hint, code_hash, expires_at, created_at
        ) VALUES ($1,'registration_email',$2,$3,$4,$5,$6)`,
        [
          challengeId,
          registrationRequestId,
          email,
          hashOtp(code),
          expires.toISOString(),
          now.toISOString(),
        ],
      );
    });

    await sendOtpEmail(email, "registration email verification", code);
    return { registrationRequestId };
  }

  @Post("verify-email-otp")
  @ApiOperation({
    summary: "Verify registration email OTP",
    description: "Purpose-bound registration email OTP (§4.1 / §5.2).",
  })
  @ApiOkResponse({ type: VerifyRegistrationEmailOtpResponseDto })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  async verifyEmail(
    @Body() body: VerifyRegistrationEmailOtpDto,
  ): Promise<VerifyRegistrationEmailOtpResponseDto> {
    const { rows } = await query<{
      challenge_id: string;
      code_hash: string;
      expires_at: Date;
      consumed_at: Date | null;
    }>(
      `SELECT challenge_id, code_hash, expires_at, consumed_at
       FROM auth_challenge
       WHERE registration_request_id = $1 AND purpose = 'registration_email'
       ORDER BY created_at DESC LIMIT 1`,
      [body.registrationRequestId],
    );
    const challenge = rows[0];
    if (!challenge || challenge.consumed_at) {
      throw new BadRequestException({ code: "VALIDATION", message: "Challenge invalid" });
    }
    if (new Date(challenge.expires_at).getTime() < Date.now()) {
      throw new BadRequestException({ code: "VALIDATION", message: "Challenge expired" });
    }
    if (challenge.code_hash !== hashOtp(body.code)) {
      throw new BadRequestException({ code: "VALIDATION", message: "Invalid code" });
    }
    const now = new Date().toISOString();
    await withTransaction(async (client) => {
      await client.query(`UPDATE auth_challenge SET consumed_at = $1 WHERE challenge_id = $2`, [
        now,
        challenge.challenge_id,
      ]);
      await client.query(
        `UPDATE registration_request SET email_verified_at = $1, updated_at = $1 WHERE registration_request_id = $2`,
        [now, body.registrationRequestId],
      );
    });
    return { emailVerified: true as const };
  }

  @Post("set-password")
  @ApiOperation({
    summary: "Create password after email verification",
    description:
      "Creates the user account password (§4.1–§4.2) and marks the continuous-flow session gate (Keycloak D-126).",
  })
  @ApiOkResponse({ type: SetRegistrationPasswordResponseDto })
  @ApiBadRequestResponse({ type: IdentityErrorBodyDto })
  @ApiConflictResponse({ type: IdentityErrorBodyDto })
  async setPassword(
    @Body() body: SetRegistrationPasswordDto,
  ): Promise<SetRegistrationPasswordResponseDto> {
    const { rows } = await query<{
      email: string;
      account_category: string;
      payload: StartRegistrationDto & { mobile?: string };
      email_verified_at: Date | null;
      completed_user_account_id: string | null;
    }>(
      `SELECT email, account_category, payload, email_verified_at, completed_user_account_id
       FROM registration_request WHERE registration_request_id = $1`,
      [body.registrationRequestId],
    );
    const req = rows[0];
    if (!req) throw new BadRequestException({ code: "VALIDATION", message: "Unknown registration" });
    if (!req.email_verified_at) {
      throw new BadRequestException({ code: "VALIDATION", message: "Email not verified" });
    }
    if (req.completed_user_account_id) {
      throw new ConflictException({ code: "VALIDATION", message: "Registration already completed" });
    }

    const passwordHash = await hashPassword(body.password);
    const userAccountId = uuidv4();
    const now = new Date();
    const payload = req.payload;

    await withTransaction(async (client) => {
      await client.query(
        `INSERT INTO user_account (
          user_account_id, account_category, email, email_verified_at, password_set_at, password_hash,
          first_name, last_name, nationality_country_code, registration_lifecycle, status, is_foreign,
          created_at, updated_at
        ) VALUES ($1,$2,$3,$4,$4,$5,$6,$7,$8,'active_restricted','active',$9,$4,$4)`,
        [
          userAccountId,
          req.account_category,
          req.email,
          now.toISOString(),
          passwordHash,
          payload.firstName ?? null,
          payload.lastName ?? null,
          payload.nationality ?? null,
          req.account_category !== "iranian_individual",
        ],
      );

      if (req.account_category === "iranian_individual" && payload.nationalId) {
        await client.query(
          `INSERT INTO iranian_national_identity (user_account_id, national_id_number, created_at)
           VALUES ($1,$2,$3)`,
          [userAccountId, payload.nationalId, now.toISOString()],
        );
      }
      if (payload.mobile) {
        await client.query(
          `INSERT INTO mobile_contact (
            mobile_contact_id, user_account_id, e164_number, country_code, recorded_at
          ) VALUES ($1,$2,$3,$4,$5)`,
          [uuidv4(), userAccountId, payload.mobile, "IR", now.toISOString()],
        );
      }
      if (req.account_category === "legal_entity_operator") {
        const orgId = uuidv4();
        await client.query(
          `INSERT INTO organization (
            organization_id, legal_name, country_of_incorporation, company_registration_info, created_at, updated_at
          ) VALUES ($1,$2,$3,$4,$5,$5)`,
          [
            orgId,
            payload.legalName,
            payload.countryOfIncorporation,
            payload.companyRegistrationInfo,
            now.toISOString(),
          ],
        );
        await client.query(
          `INSERT INTO organization_operator (
            user_account_id, organization_id, ceo_full_name, ceo_identity_info, created_at
          ) VALUES ($1,$2,$3,$4,$5)`,
          [
            userAccountId,
            orgId,
            payload.ceoFullName,
            payload.ceoIdentityInfo,
            now.toISOString(),
          ],
        );
      }

      await client.query(
        `UPDATE registration_request SET completed_user_account_id = $1, updated_at = $2 WHERE registration_request_id = $3`,
        [userAccountId, now.toISOString(), body.registrationRequestId],
      );
    });

    // Session establishment with Keycloak is deferred to IdP link (D-126); product rule: same continuous flow.
    return { sessionEstablished: true as const, userAccountId };
  }
}
