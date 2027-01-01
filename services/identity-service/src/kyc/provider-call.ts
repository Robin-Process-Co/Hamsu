import { ConflictException, HttpException, HttpStatus } from "@nestjs/common";
import { query } from "../db";
import { requireIdentityTest } from "../participation/identity-test-window";
import { isTestAccount, syntheticParticipationOpen } from "../participation/synthetic-account";

export type ProviderStep = "mobile_match" | "company_form" | "identity_video" | "identity_inquiry";

/**
 * How often one account may have one step asked within 24 hours: each question may be charged. `IDENTITY_PROVIDER_CALLS_PER_DAY`,
 * a whole number from 1 to 100. Anything else is the technical default, so a wrong value never lifts the limit.
 */
export function providerCallsPerDay(): number {
  const set = process.env.IDENTITY_PROVIDER_CALLS_PER_DAY ?? "";
  return /^([1-9]\d?|100)$/.test(set) ? Number(set) : 10;
}

/** Given only before anything about the person was sent: the service is off or has no grant, or the case has changed meanwhile. */
const NOT_SENT = new Set(["PROVIDER_NOT_ENABLED", "IDENTITY_INQUIRY_NOT_POSSIBLE"]);

/** Longer than the longest step can take with its timeouts. An attempt that is still open then belongs to a process that ended. */
const ABANDONED_AFTER = "5 minutes";

/**
 * Runs one step that asks the identity provider, once at a time for each account, across processes. `work` calls `asks`
 * right before the first question: that is what counts for the limit, also when the answer never arrives. An attempt that
 * asked nothing leaves no trace. `work` has to read the state it depends on itself, because an earlier attempt may just have ended.
 */
export async function withProviderCall<T>(userAccountId: string, step: ProviderStep, work: (asks: () => Promise<void>) => Promise<T>): Promise<T> {
  await query(
    `UPDATE provider_call_attempt SET finished_at = clock_timestamp()
     WHERE user_account_id = $1 AND step = $2 AND finished_at IS NULL AND started_at < clock_timestamp() - INTERVAL '${ABANDONED_AFTER}'`,
    [userAccountId, step]);
  const { rows } = await query<{ id: string }>(
    `INSERT INTO provider_call_attempt (user_account_id, step) VALUES ($1, $2)
     ON CONFLICT (user_account_id, step) WHERE finished_at IS NULL DO NOTHING RETURNING provider_call_attempt_id AS id`,
    [userAccountId, step]);
  if (!rows[0]) throw new ConflictException({ code: "SUBMISSION_IN_PROGRESS", message: "This step is already being processed" });
  const { id } = rows[0];

  let asked = false;
  const asks = async () => {
    await requireIdentityTest(userAccountId, step);
    const counted = await query(
      `UPDATE provider_call_attempt SET asked_at = clock_timestamp() WHERE provider_call_attempt_id = $1 AND finished_at IS NULL AND (
         SELECT count(*) FROM provider_call_attempt
         WHERE user_account_id = $2 AND step = $3 AND asked_at > clock_timestamp() - INTERVAL '24 hours') < $4`,
      [id, userAccountId, step, providerCallsPerDay()]);
    if (!counted.rowCount) {
      // Held up for so long that this attempt was closed as abandoned: another one may be asking by now.
      const open = await query(`SELECT 1 FROM provider_call_attempt WHERE provider_call_attempt_id = $1 AND finished_at IS NULL`, [id]);
      if (!open.rowCount) throw new ConflictException({ code: "SUBMISSION_IN_PROGRESS", message: "This step is already being processed" });
      throw new HttpException(
        { code: "TOO_MANY_ATTEMPTS", message: "This step was tried too often today. Try again tomorrow." }, HttpStatus.TOO_MANY_REQUESTS);
    }
    asked = true;
  };
  try {
    // Asked after the attempt is recorded, so an account cannot be listed in between. An invented person is nobody to ask about.
    if (await isTestAccount(userAccountId)) {
      throw new ConflictException({ code: "TEST_ACCOUNT_NOT_SENT", message: "This is a test account. Nothing is sent to an identity provider." });
    }
    // While test accounts may take part, nobody is asked about at all: an account that is not listed yet could be one (D-362).
    if (syntheticParticipationOpen()) {
      throw new ConflictException({ code: "PROVIDER_CLOSED_FOR_TEST", message: "Nothing is sent to an identity provider while test accounts are open on this server." });
    }
    return await work(asks);
  } catch (err) {
    if (err instanceof HttpException && NOT_SENT.has((err.getResponse() as { code?: string }).code ?? "")) asked = false;
    throw err;
  } finally {
    // The step is done either way. An attempt that could not be closed here is closed as abandoned.
    await query(
      asked ? `UPDATE provider_call_attempt SET finished_at = clock_timestamp() WHERE provider_call_attempt_id = $1`
        : `DELETE FROM provider_call_attempt WHERE provider_call_attempt_id = $1`, [id]).catch(() => undefined);
  }
}

/**
 * The hours in which the provider's own page says that the video comparison is closed (D-120): 23 to 7. Read as Tehran time,
 * which the provider has not confirmed, so it only names the likely reason of a failure and never holds back a question.
 */
export function inClosedHours(now: Date): boolean {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tehran", hour: "2-digit", hourCycle: "h23" }).format(now));
  return hour >= 23 || hour < 7;
}
