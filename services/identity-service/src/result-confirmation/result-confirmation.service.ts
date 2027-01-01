import {
  BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, ServiceUnavailableException,
} from "@nestjs/common";
import { logInfo } from "@hamsu/shared";
import { query, queryOn, withTransaction } from "../db";
import { OtpChallengeService, RESULT_CONFIRMATION_PURPOSE, type OtpSendOutcome } from "../otp/otp-challenge.service";
import { OTP_MAX_FAILED_ATTEMPTS } from "../otp/otp-policy";
import { ParticipationContextService } from "../participation/participation-context.service";
import { holdSigner, partySigner } from "../participation/party-signer";
import { resultConfirmationSmsReady, sendResultConfirmationCode } from "../sms/access-code-sms";
import { codesGoToTestNumber, requireTestCodeLeft, testNumber, testSigner } from "./test-number";

export type ConfirmationRole = "organizer" | "winner";
/** `accountId` is the signed-in account, as competition-service took it from the session. */
export type Confirmation = { confirmationId: string; role: ConfirmationRole; partyId: string; accountId: string };
/** What competition-service keeps; a repeated call gets the first answer again. */
export type Verified = { verified_at: string; authority_id: string | null; evidence_id: string };
export type CodeSent = {
  request_id: string;
  /** `unknown`: the message may or may not have been sent; the code is valid if it arrives. */
  send_outcome: "accepted" | "unknown";
  expires_at: string;
  resend_available_at: string;
  attempts_left: number;
};

/** Sends one code. `messageKey` is new for every code. Must not log the number or the code. */
export type ConfirmationCodeSender = (input: { messageKey: string; mobileE164: string; code: string }) => Promise<OtpSendOutcome>;
let codeSender: ConfirmationCodeSender | null = null;
/** Test seam: the real sender is closed until its switch is on. */
export function setConfirmationCodeSender(sender: ConfirmationCodeSender | null): void {
  codeSender = sender;
}

type Evidence = { id: string; at: Date; authority: string | null; account: string };
const answer = (row: Evidence): Verified => ({ verified_at: row.at.toISOString(), authority_id: row.authority, evidence_id: row.id });

const mismatch = () => new ConflictException({
  code: "CONFIRMATION_MISMATCH", message: "This confirmation belongs to another party or role.",
});
const confirmerChanged = () => new ConflictException({
  code: "CONFIRMER_CHANGED", message: "The account, its authority or its mobile number changed. Ask for a new code.",
});
/** One answer for a wrong, expired, replaced or unknown code. */
const codeInvalid = () => new BadRequestException({ code: "CODE_INVALID", message: "The code is wrong or no longer valid" });

/**
 * Issues and checks the code with which one party confirms a competition result (D-291). The window, the
 * confirmed set and the result belong to competition-service, the only caller.
 */
@Injectable()
export class ResultConfirmationService {
  constructor(private readonly otp: OtpChallengeService, private readonly contexts: ParticipationContextService) {}

  async sendCode(input: Confirmation): Promise<CodeSent | Verified> {
    await this.sameConfirmation(input);
    const verified = await this.verified(input);
    if (verified) return verified;
    const signer = await this.signerOf(input);

    const send = codeSender ?? (resultConfirmationSmsReady() ? sendResultConfirmationCode : null);
    const onTest = codesGoToTestNumber();
    const recipient = onTest ? testNumber() : signer.mobileE164;
    if (!send || !recipient) {
      throw new ServiceUnavailableException({ code: "SMS_NOT_AVAILABLE", message: "The confirmation code cannot be sent at the moment." });
    }
    await query(
      `INSERT INTO result_confirmation (confirmation_id, role, trading_party_id) VALUES ($1,$2,$3) ON CONFLICT (confirmation_id) DO NOTHING`,
      [input.confirmationId, input.role, input.partyId],
    );
    // Another request may have fixed it a moment ago.
    await this.sameConfirmation(input);

    const issued = await this.otp.issueThroughSender(
      { purpose: RESULT_CONFIRMATION_PURPOSE, userAccountId: input.accountId, subjectId: input.confirmationId, deliveryAddress: "",
        alsoRequire: onTest ? (client) => requireTestCodeLeft(client, input.confirmationId) : undefined },
      (code, messageKey) => send({ messageKey, mobileE164: recipient, code }),
    ).catch(async (err) => { throw await this.refusal(err, input.confirmationId); });
    if (issued.outcome === "refused" || issued.outcome === "unavailable") {
      throw new ServiceUnavailableException({
        code: "SMS_NOT_SENT", message: "The confirmation code could not be sent.", resend_available_at: issued.resendAvailableAt,
      });
    }
    const { rows } = await query<{ id: string }>(
      `INSERT INTO result_confirmation_request (confirmation_id, user_account_id, representative_authority_id, mobile_e164, challenge_id)
       VALUES ($1,$2,$3,$4,$5) RETURNING result_confirmation_request_id AS id`,
      [input.confirmationId, input.accountId, signer.authorityId, signer.mobileE164, issued.challengeId],
    );
    return {
      request_id: rows[0].id,
      send_outcome: issued.outcome,
      expires_at: issued.expiresAt,
      resend_available_at: issued.resendAvailableAt,
      attempts_left: OTP_MAX_FAILED_ATTEMPTS - issued.failedAttempts,
    };
  }

  /** The code uses itself up and the evidence is written in one transaction, while the signer is still the same. */
  async check(input: Confirmation & { requestId: string; code: string }): Promise<Verified> {
    await this.sameConfirmation(input);
    const earlier = await this.verified(input);
    if (earlier) return earlier;
    const { rows } = await query<{ authority: string | null; mobile: string; challenge: string }>(
      `SELECT representative_authority_id AS authority, mobile_e164 AS mobile, challenge_id AS challenge FROM result_confirmation_request
       WHERE result_confirmation_request_id = $1 AND confirmation_id = $2 AND user_account_id = $3`,
      [input.requestId, input.confirmationId, input.accountId],
    );
    const request = rows[0];
    if (!request) throw codeInvalid();
    try {
      await this.otp.verifyOpenChallenge({
        challengeId: request.challenge,
        expectedPurpose: RESULT_CONFIRMATION_PURPOSE,
        code: input.code,
        inSameTransaction: async (client) => {
          await holdSigner(client, input.accountId);
          const signer = await this.signerOf(input, queryOn(client));
          if (signer.authorityId !== request.authority || signer.mobileE164 !== request.mobile) throw confirmerChanged();
          await client.query(
            `INSERT INTO result_confirmation_evidence (confirmation_id, result_confirmation_request_id) VALUES ($1,$2)
             ON CONFLICT (confirmation_id) DO NOTHING`,
            [input.confirmationId, input.requestId],
          );
        },
      });
    } catch (err) {
      // The same code sent twice at once: the second finds it used up by the first.
      const meanwhile = await this.verified(input);
      if (meanwhile) return meanwhile;
      throw await this.refusal(err, input.confirmationId);
    }
    const verified = await this.verified(input);
    if (!verified) throw new Error("the confirmation was not stored");
    logInfo("identity-service", "result_confirmation_verified", { confirmationId: input.confirmationId, role: input.role });
    return verified;
  }

  /**
   * Closes the open code and says what is stored, for the end of the window. A check or a new code that is
   * under way is waited for: a verification is either in this answer, or no code stored so far can lead to
   * one. A request for a code that arrives later makes a new one. Whether the account still acts for the
   * party is not asked.
   */
  async close(input: Omit<Confirmation, "accountId">): Promise<{ verified: (Verified & { account_id: string }) | null }> {
    await this.sameConfirmation(input);
    const stored = await withTransaction(async (client) => {
      await this.otp.closeSubject(client, RESULT_CONFIRMATION_PURPOSE, input.confirmationId);
      return this.evidence(input.confirmationId, queryOn(client));
    });
    return { verified: stored && { ...answer(stored), account_id: stored.account } };
  }

  private async sameConfirmation(input: Omit<Confirmation, "accountId">): Promise<void> {
    const { rows } = await query<{ role: string; party: string }>(
      `SELECT role, trading_party_id AS party FROM result_confirmation WHERE confirmation_id = $1`, [input.confirmationId]);
    if (rows[0] && (rows[0].role !== input.role || rows[0].party !== input.partyId.toLowerCase())) throw mismatch();
  }

  /**
   * The stored result. The account that confirmed always gets it again, because the first answer may have
   * been lost. Another account gets it only while it acts for the party: the confirmation is the party's.
   */
  private async verified(input: Confirmation): Promise<Verified | null> {
    const row = await this.evidence(input.confirmationId);
    if (!row) return null;
    if (row.account !== input.accountId.toLowerCase()) await this.signerOf(input);
    return answer(row);
  }

  private async evidence(confirmationId: string, on: typeof query = query): Promise<Evidence | null> {
    const { rows } = await on<Evidence>(
      `SELECT e.result_confirmation_evidence_id AS id, e.verified_at AS at, r.representative_authority_id AS authority, r.user_account_id AS account
       FROM result_confirmation_evidence e JOIN result_confirmation_request r USING (result_confirmation_request_id)
       WHERE e.confirmation_id = $1`,
      [confirmationId],
    );
    return rows[0] ?? null;
  }

  /** Exactly the party that was named. The accounts of a joined party act for nobody (D-172). */
  private async signerOf(input: Confirmation, on: typeof query = query) {
    const signer = await (codesGoToTestNumber() ? testSigner : partySigner)(this.contexts, on, input.accountId);
    if (signer.partyId !== input.partyId.toLowerCase()) {
      throw new ForbiddenException({ code: "NOT_ACTING_FOR_PARTY", message: "This account does not act for the party" });
    }
    return signer;
  }

  /** The limits of the code as this contract names them, with the time at which each ends. */
  private async refusal(err: unknown, confirmationId: string): Promise<unknown> {
    if (!(err instanceof HttpException)) return err;
    const body = err.getResponse() as { code?: string; resendAvailableAt?: string };
    if (body.code === "VALIDATION") return codeInvalid();
    if (body.code === "RATE_LIMITED") {
      return new HttpException(body.resendAvailableAt
        ? { code: "CODE_RESEND_TOO_EARLY", message: "Wait before asking for another code", resend_available_at: body.resendAvailableAt }
        : { code: "CODE_SEND_LIMIT", message: "Too many codes were asked for" }, err.getStatus());
    }
    if (body.code === "CHALLENGE_RESTRICTED") {
      const { rows } = await query<{ until: Date | null }>(
        `SELECT MAX(restricted_until) AS until FROM auth_challenge WHERE subject_id = $1 AND purpose = $2`,
        [confirmationId, RESULT_CONFIRMATION_PURPOSE],
      );
      return new HttpException(
        { code: "CODE_ATTEMPTS_EXCEEDED", message: "Too many wrong codes", retry_at: rows[0]?.until?.toISOString() ?? null }, err.getStatus());
    }
    return err;
  }
}
