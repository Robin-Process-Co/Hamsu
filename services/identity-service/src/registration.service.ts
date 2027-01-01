import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { v4 as uuidv4 } from "uuid";
import { query, queryOn, withTransaction } from "./db";
import { hashPassword, verifyPassword } from "./crypto";
import { logInfo } from "@hamsu/shared";
import { KeycloakService } from "./keycloak.service";
import { SessionService } from "./session.service";
import { UniquenessService } from "./uniqueness.service";
import type { StartRegistrationDto } from "./dto/registration.dto";
import { isValidPasswordPolicy, normalizeIranianMobile } from "./validation/iran";
import { recordRegistrationAcceptance, testTextsForRegistration, versionsForRegistration } from "./legal/legal-text";
import { OtpChallengeService, type SentOtp } from "./otp/otp-challenge.service";
import {
  assertActiveContinuation,
  issueRegistrationContinuation,
  revokeRegistrationContinuation,
} from "./registration-continuation";
import { registrationLimited, requireMayRegister } from "./registration-limit";
import { accountCategoryOf, legalEntityColumns, pickRegistrationFields } from "./registration-payload";

/** Purpose binding for registration email OTP (§4.3 / §5.2). */
export const PURPOSE_REGISTRATION_EMAIL = "registration_email_otp";

/** Normal sign-in after the account exists but this request did not receive a session. */
export const REGISTRATION_LOGIN_PATH = "/auth/login";

function accountReadyResult() {
  return {
    sessionEstablished: false as const,
    accountReady: true as const,
    loginPath: REGISTRATION_LOGIN_PATH,
  };
}

@Injectable()
export class RegistrationService {
  constructor(
    private readonly uniqueness: UniquenessService,
    private readonly keycloak: KeycloakService,
    private readonly sessions: SessionService,
    private readonly otp: OtpChallengeService,
  ) {}

  /** The test texts for an address that may register on Test/Stage (D-362). Nothing about the address is stored. */
  async texts(email: string) {
    if (!registrationLimited()) throw new NotFoundException({ code: "LEGAL_TEXT_NOT_FOUND", message: "There are no test texts here" });
    requireMayRegister(email);
    return testTextsForRegistration();
  }

  /**
   * Starts registration after uniqueness (§3) and terms; sends purpose-bound email OTP (§4.1).
   * Password is never collected here.
   */
  async start(body: StartRegistrationDto) {
    const email = body.email.trim().toLowerCase();
    requireMayRegister(email);
    const legalVersions = await versionsForRegistration(body);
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

    const accountCategory = accountCategoryOf(body);

    // Only the selected category's fields are stored; abandoned category data is dropped.
    const payload = {
      ...pickRegistrationFields(body as unknown as Record<string, unknown>, accountCategory),
      email,
      mobile: mobileE164 ?? body.mobile,
      ...legalVersions,
    };

    const now = new Date();
    let sent: SentOtp | undefined;
    const challengeId = await withTransaction(async (client) => {
      await client.query(
        `INSERT INTO registration_request (
          registration_request_id, account_category, payload, email, created_at, updated_at
        ) VALUES ($1,$2,$3::jsonb,$4,$5,$5)`,
        [registrationRequestId, accountCategory, JSON.stringify(payload), email, now.toISOString()],
      );
      sent = await this.otp.insertChallengeInTransaction(
        client,
        {
          purpose: PURPOSE_REGISTRATION_EMAIL,
          registrationRequestId,
          deliveryAddress: email,
        },
        "registration email verification",
      );
      if (!sent.delivered) {
        throw new ServiceUnavailableException({
          code: "EMAIL_DELIVERY_FAILED",
          message: "The verification email could not be sent.",
          supportPath: "/auth/support",
        });
      }
      return sent.challengeId;
    }).finally(() => sent?.recordDelivery());

    return { registrationRequestId, challengeId };
  }

  /** Verifies registration email OTP with purpose binding (§4.1 / §5.2). */
  async verifyEmailOtp(input: {
    registrationRequestId: string;
    code: string;
    secureTransport: boolean;
  }) {
    const challenge = await this.otp.loadLatestForRegistration(
      input.registrationRequestId,
      PURPOSE_REGISTRATION_EMAIL,
    );
    if (!challenge) {
      throw new BadRequestException({ code: "VALIDATION", message: "Challenge invalid" });
    }
    await this.otp.verifyOpenChallenge({
      challengeId: challenge.challenge_id,
      expectedPurpose: PURPOSE_REGISTRATION_EMAIL,
      code: input.code,
    });
    const now = new Date().toISOString();
    await query(
      `UPDATE registration_request SET email_verified_at = $1, updated_at = $1 WHERE registration_request_id = $2`,
      [now, input.registrationRequestId],
    );
    const continuationToken = input.secureTransport
      ? await issueRegistrationContinuation(input.registrationRequestId)
      : null;
    return { emailVerified: true as const, continuationToken };
  }

  /**
   * Creates password after email verification, provisions Keycloak user, establishes session (§4.1–§4.2).
   * No second email OTP in the same continuous flow (§4.1).
   */
  async setPassword(input: {
    registrationRequestId: string;
    password: string;
    continuationToken: string | null;
  }) {
    if (!isValidPasswordPolicy(input.password)) {
      throw new BadRequestException({
        code: "VALIDATION",
        message: "Password does not meet complexity requirements",
      });
    }

    const { rows } = await query<{
      email: string;
      account_category: string;
      payload: StartRegistrationDto & {
        mobile?: string;
        /** Present only on requests stored before the V10 structured fields. */
        companyRegistrationInfo?: string;
        ceoFullName?: string;
        ceoIdentityInfo?: string;
      };
      created_at: Date;
      email_verified_at: Date | null;
      completed_user_account_id: string | null;
    }>(
      `SELECT email, account_category, payload, created_at, email_verified_at, completed_user_account_id
       FROM registration_request WHERE registration_request_id = $1`,
      [input.registrationRequestId],
    );
    const req = rows[0];
    if (!req) throw new BadRequestException({ code: "VALIDATION", message: "Unknown registration" });
    if (!req.email_verified_at) {
      throw new BadRequestException({ code: "VALIDATION", message: "Email not verified" });
    }
    await assertActiveContinuation(input.registrationRequestId, input.continuationToken);
    if (req.completed_user_account_id) {
      return this.resumeCompletedRegistration(
        input.registrationRequestId,
        req.completed_user_account_id,
        input.password,
      );
    }

    requireMayRegister(req.email);
    // The texts may have changed since the box was ticked, and a request from before a publication names none.
    const accepted = await versionsForRegistration(req.payload);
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
        const columns = legalEntityColumns(payload);
        await client.query(
          `INSERT INTO organization (
            organization_id, legal_name, country_of_incorporation, company_registration_info,
            registration_data_format, company_type, company_type_other, registration_number,
            registration_date, created_at, updated_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10)`,
          [
            orgId,
            payload.legalName,
            payload.countryOfIncorporation,
            columns.organization.company_registration_info,
            columns.organization.registration_data_format,
            columns.organization.company_type,
            columns.organization.company_type_other,
            columns.organization.registration_number,
            columns.organization.registration_date,
            now.toISOString(),
          ],
        );
        await client.query(
          `INSERT INTO organization_operator (
            user_account_id, organization_id, ceo_full_name, ceo_identity_info,
            ceo_first_name, ceo_last_name, ceo_nationality_country_code, created_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [
            userAccountId,
            orgId,
            columns.operator.ceo_full_name,
            columns.operator.ceo_identity_info,
            columns.operator.ceo_first_name,
            columns.operator.ceo_last_name,
            columns.operator.ceo_nationality_country_code,
            now.toISOString(),
          ],
        );
      }

      await recordRegistrationAcceptance(queryOn(client), userAccountId, accepted, req.created_at);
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

    try {
      let sessionId: string | null = null;
      let absoluteExpiresAt: Date | null = null;
      if (this.keycloak.isConfigured()) {
        const subject = await this.keycloak.provisionUser({
          email: req.email,
          password: input.password,
          firstName: payload.firstName,
          lastName: payload.lastName,
          userAccountId,
        });
        await query(
          `UPDATE user_account SET keycloak_subject = $1, updated_at = $2 WHERE user_account_id = $3`,
          [subject, now.toISOString(), userAccountId],
        );
        const bundle = await this.keycloak.issueUserTokens({
          keycloakSubject: subject,
          email: req.email,
          password: input.password,
        });
        const session = await this.sessions.createSession(userAccountId, subject);
        sessionId = session.sessionId;
        absoluteExpiresAt = session.absoluteExpiresAt;
        try {
          await this.sessions.storeTokens(session.sessionId, {
            accessToken: bundle.accessToken,
            refreshToken: bundle.refreshToken,
            expiresIn: bundle.expiresIn,
          });
        } catch (err) {
          if (!(err instanceof Error) || !err.message.includes("token key")) throw err;
        }
      } else {
        const session = await this.sessions.createSession(userAccountId, null);
        sessionId = session.sessionId;
        absoluteExpiresAt = session.absoluteExpiresAt;
      }
      await revokeRegistrationContinuation(input.registrationRequestId);
      return {
        sessionEstablished: true as const,
        userAccountId,
        sessionId,
        absoluteExpiresAt,
        tokens: null,
      };
    } catch {
      logInfo("identity-service", "registration_session_deferred", {
        reason: "session_issuance",
      });
      return accountReadyResult();
    }
  }

  /**
   * The account already exists. A matching password may finish the session that
   * was not issued earlier. A mismatch or a token failure does not create another account.
   */
  private async resumeCompletedRegistration(
    registrationRequestId: string,
    userAccountId: string,
    password: string,
  ) {
    const { rows } = await query<{
      email: string;
      password_hash: string | null;
      keycloak_subject: string | null;
      status: string;
      email_verified_at: Date | null;
    }>(
      `SELECT email, password_hash, keycloak_subject, status, email_verified_at
       FROM user_account WHERE user_account_id = $1`,
      [userAccountId],
    );
    const account = rows[0];
    if (
      !account?.password_hash ||
      !account.email_verified_at ||
      account.status !== "active" ||
      !(await verifyPassword(password, account.password_hash))
    ) {
      return accountReadyResult();
    }

    try {
      if (!this.keycloak.isConfigured()) {
        const session = await this.sessions.createSession(userAccountId, account.keycloak_subject);
        await revokeRegistrationContinuation(registrationRequestId);
        return {
          sessionEstablished: true as const,
          userAccountId,
          sessionId: session.sessionId,
          absoluteExpiresAt: session.absoluteExpiresAt,
          tokens: null,
        };
      }
      let subject = account.keycloak_subject;
      if (!subject) {
        subject = await this.keycloak.provisionUser({
          email: account.email,
          password,
          userAccountId,
        });
        await query(
          `UPDATE user_account SET keycloak_subject = $1, updated_at = $2 WHERE user_account_id = $3`,
          [subject, new Date().toISOString(), userAccountId],
        );
      }
      const bundle = await this.keycloak.issueUserTokens({
        keycloakSubject: subject,
        email: account.email,
        password,
      });
      const session = await this.sessions.createSession(userAccountId, subject);
      try {
        await this.sessions.storeTokens(session.sessionId, {
          accessToken: bundle.accessToken,
          refreshToken: bundle.refreshToken,
          expiresIn: bundle.expiresIn,
        });
      } catch (err) {
        if (!(err instanceof Error) || !err.message.includes("token key")) throw err;
      }
      await revokeRegistrationContinuation(registrationRequestId);
      return {
        sessionEstablished: true as const,
        userAccountId,
        sessionId: session.sessionId,
        absoluteExpiresAt: session.absoluteExpiresAt,
        tokens: null,
      };
    } catch {
      logInfo("identity-service", "registration_session_deferred", {
        reason: "session_resume",
      });
      return accountReadyResult();
    }
  }
}
