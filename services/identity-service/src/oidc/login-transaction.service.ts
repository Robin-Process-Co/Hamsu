import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { timingSafeEqual } from "crypto";
import { query } from "../db";
import { OtpChallengeService } from "../otp/otp-challenge.service";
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
      const resent = await this.otp.resend(tx.challengeId, LOGIN_OTP_PURPOSE);
      await writeLoginTransaction(transactionId, {
        ...tx,
        accountId: account.userAccountId,
        email,
        challengeId: resent.challengeId,
      });
      return { challengeId: resent.challengeId };
    }
    const issued = await this.otp.issueNewChallenge(
      {
        purpose: LOGIN_OTP_PURPOSE,
        userAccountId: account.userAccountId,
        deliveryAddress: email,
      },
      LOGIN_OTP_PURPOSE,
    );
    await writeLoginTransaction(transactionId, {
      ...tx,
      accountId: account.userAccountId,
      email,
      challengeId: issued.challengeId,
      otpVerified: false,
    });
    return { challengeId: issued.challengeId };
  }

  async verify(transactionId: string, code: string): Promise<{ verified: true }> {
    const tx = await this.requireTx(transactionId);
    if (!tx.challengeId || !tx.accountId) {
      throw new BadRequestException({ code: "VALIDATION", message: "Challenge invalid" });
    }
    await this.otp.verifyOpenChallenge({
      challengeId: tx.challengeId,
      expectedPurpose: LOGIN_OTP_PURPOSE,
      code,
    });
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
    const { rows } = await query<{ user_account_id: string }>(
      `SELECT user_account_id FROM user_account
       WHERE lower(email) = $1
         AND status = 'active'
         AND email_verified_at IS NOT NULL
         AND registration_lifecycle <> 'deactivated_incomplete'
       LIMIT 1`,
      [email],
    );
    if (!rows[0]) {
      throw new UnauthorizedException({ code: "UNAUTHORIZED", message: "Login transaction rejected" });
    }
    return { userAccountId: rows[0].user_account_id };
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
