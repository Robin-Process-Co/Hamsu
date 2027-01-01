import { ForbiddenException, HttpException, HttpStatus } from "@nestjs/common";
import type { PoolClient } from "pg";
import { query } from "../db";
import { RESULT_CONFIRMATION_PURPOSE } from "../otp/otp-challenge.service";
import type { ParticipationContextService } from "../participation/participation-context.service";
import type { PartySigner } from "../participation/party-signer";
import { syntheticOnly } from "../participation/synthetic-only";

/** Tries of one confirmation and of all together in 24 hours, sent or not: every try may have cost an SMS. */
export const TEST_CODES_PER_CONFIRMATION = 3;
export const TEST_CODES_PER_DAY = 6;

/** Stands in the records in place of the number, which is a real person's and is kept nowhere. */
const RECORDED = "test-number";

/**
 * The one number that gets the result codes of the test accounts on Stage (D-362). Null, so that nothing is sent,
 * anywhere else, without the setting, and when it is not exactly one Iranian mobile number.
 */
export function testNumber(env: Record<string, string | undefined> = process.env): string | null {
  if (env.HAMSU_APP_ENV !== "stage") return null;
  const number = /^(?:\+98|0)(9[0-9]{9})$/.exec(env.RESULT_CONFIRMATION_TEST_MOBILE ?? "");
  return number ? `+98${number[1]}` : null;
}

/** Where only test accounts act, no code goes to the number of an account: it is invented and may be a stranger's. */
export const codesGoToTestNumber = syntheticOnly;

/** The listed and test-verified person who acts for the party. No number of the account is asked for or read. */
export async function testSigner(contexts: ParticipationContextService, on: typeof query, userAccountId: string): Promise<PartySigner> {
  const context = await contexts.forAccount(userAccountId, on);
  if (!context.syntheticTest || context.organizationId !== null) {
    throw new ForbiddenException({ code: "SYNTHETIC_ACCOUNT_REQUIRED", message: "Only listed test accounts may do this here" });
  }
  if (!context.verified || !context.partyId) {
    throw new ForbiddenException({ code: context.organizer.reasons[0] ?? "IDENTITY_NOT_VERIFIED", message: "Only a verified party can confirm this" });
  }
  return { partyId: context.partyId, authorityId: null, mobileE164: RECORDED };
}

/** Run in the transaction that stores the code, so that two requests at once cannot pass the limit together. */
export async function requireTestCodeLeft(client: PoolClient, confirmationId: string): Promise<void> {
  await client.query(`SELECT pg_advisory_xact_lock(hashtext('result_confirmation_test_number'))`);
  const { rows: [tries] } = await client.query<{ day: number; own: number }>(
    `SELECT COUNT(*)::int AS day, COUNT(*) FILTER (WHERE subject_id = $2)::int AS own
     FROM auth_challenge WHERE purpose = $1 AND created_at > NOW() - INTERVAL '24 hours'`, [RESULT_CONFIRMATION_PURPOSE, confirmationId]);
  if (tries.day < TEST_CODES_PER_DAY && tries.own < TEST_CODES_PER_CONFIRMATION) return;
  throw new HttpException({ code: "RATE_LIMITED", message: "The codes of this test are used up" }, HttpStatus.TOO_MANY_REQUESTS);
}
