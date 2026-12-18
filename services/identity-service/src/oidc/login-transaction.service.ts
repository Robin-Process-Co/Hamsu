import {
  BadRequestException,
  HttpException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { timingSafeEqual } from "crypto";
import { query } from "../db";
import { IssuedOtp, OtpChallengeService } from "../otp/otp-challenge.service";
import { sha256Hex } from "./pkce";
import {
  deleteLoginTransaction,
  readLoginTransaction,
  writeLoginTransaction,
} from "./login-transaction.store";

export const LOGIN_OTP_PURPOSE = "sign_in";

function serviceAuthorized(presented: string | undefined): boolean {
  const expected = process.env.LOGIN_TRANSACTION_SECRET || "";
  if (expected.length < 16 || !presented) return false;
  const left = Buffer.from(presented);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

@Injectable()
export class LoginTransactionService {
  constructor(private readonly otp: OtpChallengeService) {}

  assertService(header: string | undefined): void {
    if (!serviceAuthorized(header)) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Login transaction rejected" });
    }
  }

  async send(transactionId: string, emailRaw: string): Promise<{ challengeId: string }> {
    const email = emailRaw.trim().toLowerCase();
    const tx = await this.requireTx(transactionId);
    if (tx.email && tx.email !== email) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Login transaction rejected" });
    }
    const account = await this.requireActiveAccount(email);
    if (tx.accountId && tx.accountId !== account.userAccountId) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Login transaction rejected" });
    }
    if (tx.challengeId && !tx.otpVerified) {
      try {
        const resent = await this.otp.resend(tx.challengeId, LOGIN_OTP_PURPOSE);
        await this.requireDelivered(resent.challengeId, resent.delivered);
        await writeLoginTransaction(transactionId, {
          ...tx,
          accountId: account.userAccountId,
          email,
          challengeId: resent.challengeId,
        });
        return this.delivery(resent);
      } catch (err) {
        if (!this.closedChallenge(err)) throw err;
      }
    }
    const issued = await this.otp.issueNewChallenge(
      {
        purpose: LOGIN_OTP_PURPOSE,
        userAccountId: account.userAccountId,
        deliveryAddress: email,
      },
      LOGIN_OTP_PURPOSE,
    );
    await this.requireDelivered(issued.challengeId, issued.delivered);
    await writeLoginTransaction(transactionId, {
      ...tx,
      accountId: account.userAccountId,
      email,
      challengeId: issued.challengeId,
      otpVerified: false,
    });
    return this.delivery(issued);
  }

  async verify(transactionId: string, code: string): Promise<{ verified: true }> {
    const tx = await this.requireTx(transactionId);
    if (!tx.challengeId || !tx.accountId) {
      throw new BadRequestException({ code: "VALIDATION", message: "Challenge invalid" });
    }
    try {
      await this.otp.verifyOpenChallenge({
        challengeId: tx.challengeId,
        expectedPurpose: LOGIN_OTP_PURPOSE,
        code,
      });
    } catch (err) {
      if (err instanceof HttpException) {
        const body = err.getResponse();
        const record = typeof body === "object" && body ? (body as { code?: string; message?: string }) : {};
        if (record.message === "Challenge expired") {
          throw new BadRequestException({ code: "OTP_EXPIRED", message: "Challenge expired" });
        }
        if (record.code === "CHALLENGE_RESTRICTED" || err.getStatus() === 429) {
          throw new HttpException(
            { code: "OTP_RESTRICTED", message: "Verification temporarily restricted" },
            err.getStatus(),
          );
        }
        throw new BadRequestException({ code: "OTP_INVALID", message: "Invalid code" });
      }
      throw err;
    }
    await writeLoginTransaction(transactionId, { ...tx, otpVerified: true });
    return { verified: true };
  }

  async assertVerified(transactionId: string, email: string, subject: string): Promise<string> {
    const tx = await readLoginTransaction(transactionId);
    if (!tx?.otpVerified || !tx.accountId || tx.email !== email) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Login transaction rejected" });
    }
    const { rows } = await query<{ keycloak_subject: string | null }>(
      `SELECT keycloak_subject FROM user_account WHERE user_account_id = $1 AND status = 'active'`,
      [tx.accountId],
    );
    const account = rows[0];
    if (!account) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Login transaction rejected" });
    }
    if (account.keycloak_subject && account.keycloak_subject !== subject) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Login transaction rejected" });
    }
    if (!account.keycloak_subject) {
      await query(
        `UPDATE user_account SET keycloak_subject = $2, updated_at = NOW() WHERE user_account_id = $1`,
        [tx.accountId, subject],
      );
    }
    await deleteLoginTransaction(transactionId);
    return tx.accountId;
  }

  private async requireTx(transactionId: string) {
    const tx = await readLoginTransaction(transactionId);
    if (!tx) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Login transaction rejected" });
    }
    return tx;
  }

  private async requireActiveAccount(email: string): Promise<{ userAccountId: string }> {
    const { rows } = await query<{
      user_account_id: string;
      status: string;
      deactivation_reason: string | null;
      email_verified_at: Date | null;
      registration_lifecycle: string;
    }>(
      `SELECT user_account_id, status, deactivation_reason, email_verified_at, registration_lifecycle
       FROM user_account
       WHERE lower(email) = $1
       LIMIT 1`,
      [email],
    );
    const row = rows[0];
    if (!row) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Login transaction rejected" });
    }
    const ready =
      row.status === "active" &&
      row.email_verified_at != null &&
      row.registration_lifecycle !== "deactivated_incomplete";
    if (!ready) {
      throw new UnauthorizedException({
        code:
          row.deactivation_reason === "password_replacement_required"
            ? "ACCOUNT_PASSWORD_REPLACEMENT"
            : "ACCOUNT_HOLD",
        message: "Login transaction rejected",
      });
    }
    return { userAccountId: row.user_account_id };
  }

  private closedChallenge(err: unknown): boolean {
    if (!(err instanceof HttpException) || err.getStatus() === 429) return false;
    const body = err.getResponse();
    const message = typeof body === "object" && body ? (body as { message?: string }).message || "" : "";
    return message === "Challenge invalid" || message === "Challenge expired";
  }

  private delivery(issued: IssuedOtp): {
    challengeId: string;
    delivered: true;
    expiresAt: string;
    resendAvailableAt: string;
  } {
    return {
      challengeId: issued.challengeId,
      delivered: true,
      expiresAt: issued.expiresAt,
      resendAvailableAt: issued.resendAvailableAt,
    };
  }

  private async requireDelivered(challengeId: string, delivered: boolean): Promise<void> {
    if (delivered) return;
    await query(
      `UPDATE auth_challenge
       SET status = 'superseded', consumed_at = COALESCE(consumed_at, NOW())
       WHERE challenge_id = $1 AND status = 'open'`,
      [challengeId],
    );
    throw new ServiceUnavailableException({
      code: "OTP_NOT_DELIVERED",
      message: "Verification code was not sent",
    });
  }
}

export function bindingMatches(presented: string | null, expectedHash: string): boolean {
  if (!presented) return false;
  const left = Buffer.from(sha256Hex(presented));
  const right = Buffer.from(expectedHash);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function unavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: "AUTH_SERVICE_UNAVAILABLE",
    message: "Identity provider unavailable",
  });
}
