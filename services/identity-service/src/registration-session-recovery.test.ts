/**
 * Account creation can succeed while session issuance fails.
 * The response must point to normal sign-in and must not create a second account or a session.
 * Synthetic data only. Never prints passwords, tokens, or addresses.
 */
import { strict as assert } from "assert";
import { HttpException, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { query } from "./db";
import { RegistrationService, REGISTRATION_LOGIN_PATH } from "./registration.service";
import { SessionService } from "./session.service";
import {
  closePool,
  insertOpenChallengeFixture,
  resetIdentitySchemaForTests,
  seedRegistrationRequest,
} from "./otp/otp-test-harness";
import type { KeycloakService } from "./keycloak.service";
import type { OtpChallengeService } from "./otp/otp-challenge.service";
import { UniquenessService } from "./uniqueness.service";
import { publishRegistrationTexts } from "./legal/legal-text.test-helper";
import { issueRegistrationContinuation, resolveRegistrationContinuation } from "./registration-continuation";

const PASSWORD = "Valid1!x";

function failingKeycloak(): KeycloakService {
  return {
    isConfigured: () => true,
    provisionUser: async () => "subject-deferred",
    issueUserTokens: async () => {
      throw new ServiceUnavailableException({
        code: "AUTH_SERVICE_UNAVAILABLE",
        message: "Identity provider token issuance failed",
      });
    },
  } as unknown as KeycloakService;
}

function succeedingKeycloak(): KeycloakService {
  return {
    isConfigured: () => true,
    provisionUser: async () => "subject-ok",
    issueUserTokens: async () => ({
      accessToken: "redacted",
      refreshToken: "redacted",
      expiresIn: 900,
      refreshExpiresIn: 900,
      tokenType: "Bearer",
    }),
  } as unknown as KeycloakService;
}

function build(keycloak: KeycloakService, sessions: SessionService): RegistrationService {
  return new RegistrationService(
    {} as UniquenessService,
    keycloak,
    sessions,
    {} as OtpChallengeService,
  );
}

async function markVerified(registrationRequestId: string, texts: object = {}): Promise<void> {
  await query(
    `UPDATE registration_request SET email_verified_at = NOW(), payload = payload || $2::jsonb WHERE registration_request_id = $1`,
    [registrationRequestId, JSON.stringify(texts)],
  );
}

async function counts(): Promise<{ accounts: string; sessions: string }> {
  const accounts = await query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM user_account`);
  const sessions = await query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM auth_session`);
  return { accounts: accounts.rows[0].c, sessions: sessions.rows[0].c };
}

async function run() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required for registration-session-recovery.test.ts");
  }
  await resetIdentitySchemaForTests();
  const sessions = new SessionService();

  const unbound = await seedRegistrationRequest("continuation-required");
  await markVerified(unbound.registrationRequestId);
  await assert.rejects(
    () =>
      build(succeedingKeycloak(), sessions).setPassword({
        registrationRequestId: unbound.registrationRequestId,
        password: PASSWORD,
        continuationToken: null,
      }),
    (err: unknown) => err instanceof UnauthorizedException,
  );
  let tally = await counts();
  assert.equal(tally.accounts, "0", "request id alone must not create an account");
  assert.equal(tally.sessions, "0");

  // No published text, no acceptance and no account; the same for a request that names a text from before.
  const early = await seedRegistrationRequest("no-legal-text");
  await markVerified(early.registrationRequestId);
  const earlyToken = await issueRegistrationContinuation(early.registrationRequestId);
  const refused = (code: string) => assert.rejects(
    build(succeedingKeycloak(), sessions).setPassword({ registrationRequestId: early.registrationRequestId, password: PASSWORD, continuationToken: earlyToken }),
    (err: unknown) => err instanceof HttpException && (err.getResponse() as { code: string }).code === code,
  );
  await refused("LEGAL_TEXT_NOT_PUBLISHED");
  const texts = await publishRegistrationTexts();
  await query(`UPDATE registration_request SET payload = '{"termsVersion":"mvp-terms-1","privacyVersion":"mvp-privacy-1"}' WHERE registration_request_id = $1`, [early.registrationRequestId]);
  await refused("LEGAL_TEXT_CHANGED");
  assert.equal((await counts()).accounts, "0");
  assert.equal((await query(`SELECT 1 FROM legal_text_acceptance`)).rowCount, 0);

  // The person begins again with the same e-mail. The cookie of the first request neither hides the new one nor opens its password step.
  const { rows: [{ email }] } = await query<{ email: string }>(`SELECT email FROM registration_request WHERE registration_request_id = $1`, [early.registrationRequestId]);
  const mailbox = new RegistrationService(new UniquenessService(), succeedingKeycloak(), sessions, {
    insertChallengeInTransaction: async () => ({ challengeId: "00000000-0000-4000-8000-000000000001", delivered: true, recordDelivery: async () => undefined }),
  } as never);
  const { registrationRequestId: begunAgain } = await mailbox.start({
    category: "individual", individualOrigin: "non_iranian", email, termsAccepted: true, nationality: "DE", ...texts,
  } as never);
  assert.notEqual(begunAgain, early.registrationRequestId);
  const step = (token: string | null) => resolveRegistrationContinuation({ token, requestId: begunAgain });
  await insertOpenChallengeFixture({ purpose: "registration_email_otp", registrationRequestId: begunAgain, plaintextCode: "123456" });
  assert.deepEqual(await step(earlyToken), { step: "email_otp", registrationRequestId: begunAgain });
  await markVerified(begunAgain);
  assert.deepEqual(await step(earlyToken), { step: "continuation_required" });
  await assert.rejects(build(succeedingKeycloak(), sessions).setPassword({ registrationRequestId: begunAgain, password: PASSWORD, continuationToken: earlyToken }), UnauthorizedException);
  assert.deepEqual(await step(await issueRegistrationContinuation(begunAgain)), { step: "password", registrationRequestId: begunAgain });

  const failed = await seedRegistrationRequest("session-deferred");
  await markVerified(failed.registrationRequestId, texts);
  const failedToken = await issueRegistrationContinuation(failed.registrationRequestId);
  const deferred = build(failingKeycloak(), sessions);
  const first = await deferred.setPassword({
    registrationRequestId: failed.registrationRequestId,
    password: PASSWORD,
    continuationToken: failedToken,
  });
  if (!("accountReady" in first) || first.accountReady !== true || first.loginPath !== REGISTRATION_LOGIN_PATH) {
    throw new Error("expected account ready");
  }
  assert.equal(first.sessionEstablished, false);
  assert.equal("tokens" in first, false);
  assert.equal("sessionId" in first, false);
  tally = await counts();
  assert.equal(tally.accounts, "1");
  assert.equal(tally.sessions, "0");

  const second = await deferred.setPassword({
    registrationRequestId: failed.registrationRequestId,
    password: PASSWORD,
    continuationToken: failedToken,
  });
  if (!("accountReady" in second) || second.accountReady !== true || second.sessionEstablished !== false) {
    throw new Error("expected account ready on retry");
  }
  tally = await counts();
  assert.equal(tally.accounts, "1", "retry must not create a duplicate account");
  assert.equal(tally.sessions, "0", "retry must not issue a session");

  const mismatched = await build(succeedingKeycloak(), sessions).setPassword({
    registrationRequestId: failed.registrationRequestId,
    password: "Other1!x",
    continuationToken: failedToken,
  });
  if (!("accountReady" in mismatched) || mismatched.sessionEstablished !== false) {
    throw new Error("wrong password must not start a session");
  }
  tally = await counts();
  assert.equal(tally.accounts, "1");
  assert.equal(tally.sessions, "0");

  const resumed = await build(succeedingKeycloak(), sessions).setPassword({
    registrationRequestId: failed.registrationRequestId,
    password: PASSWORD,
    continuationToken: failedToken,
  });
  if (!resumed.sessionEstablished || !resumed.sessionId) {
    throw new Error("matching password should finish the missing session");
  }
  tally = await counts();
  assert.equal(tally.accounts, "1", "resume must not create a duplicate account");
  assert.equal(tally.sessions, "1");

  const ok = await seedRegistrationRequest("session-issued");
  await markVerified(ok.registrationRequestId, texts);
  const okToken = await issueRegistrationContinuation(ok.registrationRequestId);
  const issued = await build(succeedingKeycloak(), sessions).setPassword({
    registrationRequestId: ok.registrationRequestId,
    password: PASSWORD,
    continuationToken: okToken,
  });
  if (!issued.sessionEstablished || !issued.sessionId) {
    throw new Error("expected a session");
  }
  assert.equal("accountReady" in issued, false);
  tally = await counts();
  assert.equal(tally.accounts, "2");
  assert.equal(tally.sessions, "2");

  // One acceptance per account and text, in its language and from the moment the form was sent. Nothing in the earlier table.
  const accepted = await query<{ kind: string; language: string; n: string; at_start: boolean }>(
    `SELECT v.kind, a.language, COUNT(*)::text AS n, bool_and(a.accepted_at = r.created_at) AS at_start
     FROM legal_text_acceptance a JOIN legal_text_version v USING (legal_text_version_id)
     JOIN registration_request r ON r.completed_user_account_id = a.user_account_id GROUP BY 1, 2 ORDER BY 1`);
  assert.deepEqual(accepted.rows, ["privacy", "terms"].map((kind) => ({ kind, language: "fa", n: "2", at_start: true })));
  assert.equal((await query(`SELECT 1 FROM terms_acceptance`)).rowCount, 0);

  // eslint-disable-next-line no-console
  console.log("identity-service registration session recovery tests passed");
  await closePool();
}

run().catch(async (err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  try {
    await closePool();
  } catch {
    /* ignore */
  }
  process.exit(1);
});
