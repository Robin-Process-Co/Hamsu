import {
  BadRequestException,
  ConflictException,
  Injectable,
} from "@nestjs/common";
import { v4 as uuidv4 } from "uuid";
import { query, withTransaction } from "./db";
import { generateOtpCode, hashOtp, hashPassword } from "./crypto";
import { sendOtpEmail } from "./mail";
import { KeycloakService } from "./keycloak.service";
import { SessionService } from "./session.service";
import { UniquenessService } from "./uniqueness.service";
import type { StartRegistrationDto } from "./dto/registration.dto";
import { normalizeIranianMobile } from "./validation/iran";

/** Purpose binding for registration email OTP (§4.3 / §5.2). */
export const PURPOSE_REGISTRATION_EMAIL = "registration_email_otp";

@Injectable()
export class RegistrationService {
  constructor(
    private readonly uniqueness: UniquenessService,
    private readonly keycloak: KeycloakService,
    private readonly sessions: SessionService,
  ) {}

  /**
   * Starts registration after uniqueness (§3) and terms; sends purpose-bound email OTP (§4.1).
   * Password is never collected here.
   */
  async start(body: StartRegistrationDto) {
    const email = body.email.trim().toLowerCase();
    const isIranian =
      body.category === "individual" && body.individualOrigin === "iranian";

    await this.uniqueness.assertRegistrationIdentifiersAvailable({
      email,
      nationalId: isIranian ? body.nationalId : undefined,
      mobile: isIranian ? body.mobile : undefined,
      checkIranianMobile: isIranian,
    });

    let mobileE164: string | undefined;
    if (isIranian) {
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
      termsVersion: body.termsVersion || "mvp-terms-1",
      privacyVersion: body.privacyVersion || "mvp-privacy-1",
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
        ) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          challengeId,
          PURPOSE_REGISTRATION_EMAIL,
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

  /** Verifies registration email OTP with purpose binding (§4.1 / §5.2). */
  async verifyEmailOtp(input: { registrationRequestId: string; code: string }) {
    const { rows } = await query<{
      challenge_id: string;
      code_hash: string;
      expires_at: Date;
      consumed_at: Date | null;
      purpose: string;
    }>(
      `SELECT challenge_id, code_hash, expires_at, consumed_at, purpose
       FROM auth_challenge
       WHERE registration_request_id = $1 AND purpose = $2
       ORDER BY created_at DESC LIMIT 1`,
      [input.registrationRequestId, PURPOSE_REGISTRATION_EMAIL],
    );
    const challenge = rows[0];
    if (!challenge || challenge.consumed_at) {
      throw new BadRequestException({ code: "VALIDATION", message: "Challenge invalid" });
    }
    if (challenge.purpose !== PURPOSE_REGISTRATION_EMAIL) {
      throw new BadRequestException({ code: "VALIDATION", message: "Challenge purpose mismatch" });
    }
    if (new Date(challenge.expires_at).getTime() < Date.now()) {
      throw new BadRequestException({ code: "VALIDATION", message: "Challenge expired" });
    }
    if (challenge.code_hash !== hashOtp(input.code)) {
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
        [now, input.registrationRequestId],
      );
    });
    return { emailVerified: true as const };
  }

  /**
   * Creates password after email verification, provisions Keycloak user, establishes session (§4.1–§4.2).
   * No second email OTP in the same continuous flow (§4.1).
   */
  async setPassword(input: { registrationRequestId: string; password: string }) {
    const { rows } = await query<{
      email: string;
      account_category: string;
      payload: StartRegistrationDto & {
        mobile?: string;
        termsVersion?: string;
        privacyVersion?: string;
      };
      email_verified_at: Date | null;
      completed_user_account_id: string | null;
    }>(
      `SELECT email, account_category, payload, email_verified_at, completed_user_account_id
       FROM registration_request WHERE registration_request_id = $1`,
      [input.registrationRequestId],
    );
    const req = rows[0];
    if (!req) throw new BadRequestException({ code: "VALIDATION", message: "Unknown registration" });
    if (!req.email_verified_at) {
      throw new BadRequestException({ code: "VALIDATION", message: "Email not verified" });
    }
    if (req.completed_user_account_id) {
      throw new ConflictException({ code: "VALIDATION", message: "Registration already completed" });
    }

    const passwordHash = await hashPassword(input.password);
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
        `INSERT INTO terms_acceptance (
          terms_acceptance_id, user_account_id, terms_version, privacy_version, accepted_at
        ) VALUES ($1,$2,$3,$4,$5)`,
        [
          uuidv4(),
          userAccountId,
          payload.termsVersion || "mvp-terms-1",
          payload.privacyVersion || "mvp-privacy-1",
          now.toISOString(),
        ],
      );
      await client.query(
        `INSERT INTO auth_method_setting (user_account_id, active_method, updated_at)
         VALUES ($1,'email',$2)`,
        [userAccountId, now.toISOString()],
      );

      await client.query(
        `UPDATE registration_request SET completed_user_account_id = $1, updated_at = $2 WHERE registration_request_id = $3`,
        [userAccountId, now.toISOString(), input.registrationRequestId],
      );
    });

    let tokens = null;
    let sessionId: string | null = null;
    if (this.keycloak.isConfigured()) {
      const subject = await this.keycloak.provisionUser({
        email: req.email,
        password: input.password,
        firstName: payload.firstName,
        lastName: payload.lastName,
        userAccountId,
      });
      await query(`UPDATE user_account SET keycloak_subject = $1, updated_at = $2 WHERE user_account_id = $3`, [
        subject,
        now.toISOString(),
        userAccountId,
      ]);
      const bundle = await this.keycloak.issueUserTokens({
        keycloakSubject: subject,
        email: req.email,
        password: input.password,
      });
      const session = await this.sessions.createSession(userAccountId, subject);
      sessionId = session.sessionId;
      tokens = {
        accessToken: bundle.accessToken,
        refreshToken: bundle.refreshToken,
        expiresIn: bundle.expiresIn,
        refreshExpiresIn: bundle.refreshExpiresIn,
        tokenType: bundle.tokenType,
      };
    } else {
      const session = await this.sessions.createSession(userAccountId, null);
      sessionId = session.sessionId;
    }

    return {
      sessionEstablished: true as const,
      userAccountId,
      sessionId,
      tokens,
    };
  }
}
