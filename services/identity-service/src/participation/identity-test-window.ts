import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import type { PoolClient } from "pg";
import { query, queryOn, withTransaction } from "../db";
import type { ProviderStep } from "../kyc/provider-call";
import { registeredWithTestTexts } from "../legal/legal-text";
import { registrationLimited } from "../registration-limit";
import { noSmsForTestAccount } from "../sms/test-account-guard";
import { isTestAccount, syntheticParticipationOpen } from "./synthetic-account";

export const MAX_TEST_HOURS = 24;
/** Windows of one account in these days while nothing was asked. After the first question there is no further one. */
export const MAX_TESTS_PER_ACCOUNT = 3;
/** The questions and the SMS codes of an account are counted over these days, whatever window they were in. */
const PERIOD = "INTERVAL '30 days'";
/** The code that proves possession of the mobile number: a first one and one more. */
export const MAX_TEST_CODES = 2;
type Environment = Record<string, string | undefined>;
/** What may be asked, each once. The company form is not part of it. */
const STEPS: readonly ProviderStep[] = ["mobile_match", "identity_video", "identity_inquiry"];

/** Whether windows have an effect: on Stage only, and only with the exact word. */
export function identityTestOpen(env: Environment = process.env): boolean {
  return env.HAMSU_APP_ENV === "stage" && env.IDENTITY_TEST_WINDOW_ENABLED === "true";
}

/** A start with the switch on outside Stage, with any other word, or beside open test accounts is a mistake that must not run. */
export function requireIdentityTestSetting(env: Environment = process.env): void {
  const set = env.IDENTITY_TEST_WINDOW_ENABLED;
  if (set === undefined || set === "false") return;
  if (!identityTestOpen(env)) throw new Error("IDENTITY_TEST_WINDOW_ENABLED may be true on Stage only, and is false everywhere else");
  if (syntheticParticipationOpen(env)) throw new Error("IDENTITY_TEST_WINDOW_ENABLED and SYNTHETIC_PARTICIPATION_ENABLED are never on together");
}

const closed = () => new ConflictException({
  code: "IDENTITY_TEST_CLOSED", message: "No identity check is open for this account on this server. Nothing was sent and nothing was rejected.",
});

/**
 * Asked right before every question to the provider. Where only test mailboxes register, a question needs an open window of
 * this very account, and each step is asked once in 30 days. A question whose answer never arrived is used up too, because
 * it may be charged. An environment that cannot be named counts as such a server.
 */
export async function requireIdentityTest(userAccountId: string, step: ProviderStep): Promise<void> {
  if (!registrationLimited()) return;
  if (!identityTestOpen() || !STEPS.includes(step)) throw closed();
  const { rows: [window] } = await query<{ used: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM provider_call_attempt a
       WHERE a.user_account_id = w.user_account_id AND a.step = $2 AND a.asked_at > clock_timestamp() - ${PERIOD}) AS used
     FROM identity_test_window w WHERE w.user_account_id = $1 AND w.ended_at IS NULL AND w.ends_at > clock_timestamp()
     ORDER BY w.opened_at DESC LIMIT 1`, [userAccountId, step]);
  if (!window) throw closed();
  if (window.used) {
    throw new ConflictException({
      code: "IDENTITY_TEST_USED", message: "This step was already asked once. Nothing was sent, and it is not repeated.",
    });
  }
}

/**
 * The same for the SMS code of the mobile step, asked while the account is locked and before a code is stored. Every stored
 * code of the 30 days counts, whatever became of it. A code that was sent before the end stays valid for its few minutes.
 */
export async function requireIdentityTestCode(client: PoolClient, userAccountId: string, purpose: string): Promise<void> {
  if (!registrationLimited()) return;
  if (!identityTestOpen()) throw closed();
  const { rows: [window] } = await client.query<{ codes: number }>(
    `SELECT (SELECT count(*) FROM auth_challenge c WHERE c.user_account_id = w.user_account_id AND c.purpose = $2 AND c.created_at > clock_timestamp() - ${PERIOD})::int AS codes
     FROM identity_test_window w WHERE w.user_account_id = $1 AND w.ended_at IS NULL AND w.ends_at > clock_timestamp()
     ORDER BY w.opened_at DESC LIMIT 1`, [userAccountId, purpose]);
  if (!window) throw closed();
  if (window.codes >= MAX_TEST_CODES) {
    throw new ConflictException({
      code: "IDENTITY_TEST_CODES_USED", message: "All SMS codes of this identity check were used. Nothing was sent.",
    });
  }
}

type Row = {
  id: string; user_account_id: string; reason: string; cost_approval: string; opened_by: string; opened_at: Date; ends_at: Date;
  ended_at: Date | null; ended_by: string | null; end_reason: string | null; current: boolean; asked: Array<{ step: ProviderStep; at: string }>;
};
// A question belongs to the last window opened before it: one let through right before the end is stamped a moment after it.
const COLUMNS = `identity_test_window_id AS id, user_account_id, reason, cost_approval, opened_by, opened_at, ends_at, ended_at, ended_by, end_reason,
  (ended_at IS NULL AND ends_at > clock_timestamp()) AS current,
  (SELECT COALESCE(json_agg(json_build_object('step', a.step, 'at', a.asked_at) ORDER BY a.asked_at), '[]'::json) FROM provider_call_attempt a
   WHERE a.user_account_id = identity_test_window.user_account_id AND a.asked_at >= identity_test_window.opened_at
     AND NOT EXISTS (SELECT 1 FROM identity_test_window later WHERE later.user_account_id = a.user_account_id
       AND later.opened_at > identity_test_window.opened_at AND later.opened_at <= a.asked_at)) AS asked`;
const entry = (row: Row) => ({
  id: row.id, userAccountId: row.user_account_id, reason: row.reason, costApproval: row.cost_approval, current: row.current,
  openedBy: row.opened_by, openedAt: row.opened_at.toISOString(), endsAt: row.ends_at.toISOString(),
  endedBy: row.ended_by, endedAt: row.ended_at?.toISOString() ?? null, endReason: row.end_reason,
  asked: row.asked.map(({ step, at }) => ({ step, at: new Date(at).toISOString() })),
});
const written = (value: string, field: string) => {
  if (!value.trim()) throw new BadRequestException({ code: "VALIDATION", message: "A text is required", field });
  return value.trim();
};

/** The newest 50 windows with what was asked in each, and whether they have an effect on this server now. */
export async function identityTests() {
  const { rows } = await query<Row>(`SELECT ${COLUMNS} FROM identity_test_window ORDER BY opened_at DESC, identity_test_window_id LIMIT 50`);
  return { open: identityTestOpen(), maxHours: MAX_TEST_HOURS, steps: STEPS, entries: rows.map(entry) };
}

/**
 * Opens the window of one Iranian person's own account, one at a time on the whole server. It asks nothing and switches no
 * provider service on. An account of an invented person is refused, and one that gets no SMS here too: its first question
 * would be paid for and the next step could never be done.
 */
export async function openIdentityTest(operatorId: string, input: { userAccountId: string; hours: number; costApproval: string; reason: string }) {
  const reason = written(input.reason, "reason");
  const costApproval = written(input.costApproval, "costApproval");
  if (!identityTestOpen()) throw new ConflictException({ code: "IDENTITY_TESTS_CLOSED", message: "Identity checks are not open on this server" });
  return withTransaction(async (client) => {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('identity_test_window'))`);
    const { rows: [account] } = await client.query<{ account_category: string; status: string }>(
      `SELECT account_category, status FROM user_account WHERE user_account_id = $1 FOR UPDATE`, [input.userAccountId]);
    if (!account) throw new NotFoundException({ code: "ACCOUNT_NOT_FOUND", message: "Account not found" });
    if (account.status !== "active") throw new ConflictException({ code: "ACCOUNT_NOT_ACTIVE", message: "The account is not active" });
    if (account.account_category !== "iranian_individual" || (await isTestAccount(input.userAccountId, queryOn(client)))
      || (await registeredWithTestTexts(input.userAccountId, queryOn(client)))) {
      throw new ConflictException({
        code: "IDENTITY_TEST_REFUSED",
        message: "Only for the own account of an Iranian person, and never for one that was listed as a test account or registered with the test texts",
      });
    }
    const running = await client.query(`SELECT 1 FROM identity_test_window WHERE ended_at IS NULL AND ends_at > clock_timestamp()`);
    if (running.rowCount) throw new ConflictException({ code: "IDENTITY_TEST_RUNNING", message: "Another identity check is open. End it first." });
    const { rows: [earlier] } = await client.query<{ count: number; asked: boolean; codes: number }>(
      `SELECT (SELECT count(*) FROM identity_test_window WHERE user_account_id = $1 AND opened_at > clock_timestamp() - ${PERIOD})::int AS count,
         EXISTS (SELECT 1 FROM provider_call_attempt WHERE user_account_id = $1 AND asked_at > clock_timestamp() - ${PERIOD}) AS asked,
         (SELECT count(*) FROM auth_challenge WHERE user_account_id = $1 AND purpose = 'sms_access' AND created_at > clock_timestamp() - ${PERIOD})::int AS codes`, [input.userAccountId]);
    // Without a code left the match would be asked, and may be charged, for a check that cannot be finished.
    if (earlier.asked || earlier.codes >= MAX_TEST_CODES) {
      throw new ConflictException({ code: "IDENTITY_TEST_ASKED", message: "The provider was already asked about this account in the last 30 days, or all its SMS codes of that time were used. None was opened." });
    }
    if (earlier.count >= MAX_TESTS_PER_ACCOUNT) {
      throw new ConflictException({ code: "IDENTITY_TEST_LIMIT", message: `This account already had ${MAX_TESTS_PER_ACCOUNT} identity checks in 30 days. None was opened.` });
    }
    if (await noSmsForTestAccount(input.userAccountId)) {
      throw new ConflictException({ code: "IDENTITY_TEST_NO_SMS", message: "This account gets no SMS on this server, because its mailbox is a test mailbox. The check could not be finished." });
    }
    const { rows } = await client.query<Row>(
      `INSERT INTO identity_test_window (user_account_id, reason, cost_approval, opened_by, opened_at, ends_at)
       SELECT $1, $2, $3, $4, t.now, t.now + make_interval(hours => $5) FROM (SELECT clock_timestamp() AS now) t RETURNING ${COLUMNS}`,
      [input.userAccountId, reason, costApproval, operatorId, input.hours]);
    return entry(rows[0]);
  });
}

/** Ends a window at once. Possible on every server and with the switch off. A question that is already under way is not called back. */
export async function endIdentityTest(operatorId: string, id: string, reason: string) {
  const { rows } = await query<Row>(
    `UPDATE identity_test_window SET ended_at = clock_timestamp(), ended_by = $2, end_reason = $3
     WHERE identity_test_window_id = $1 AND ended_at IS NULL AND ends_at > clock_timestamp() RETURNING ${COLUMNS}`, [id, operatorId, written(reason, "reason")]);
  if (rows[0]) return entry(rows[0]);
  const known = await query(`SELECT 1 FROM identity_test_window WHERE identity_test_window_id = $1`, [id]);
  if (!known.rowCount) throw new NotFoundException({ code: "IDENTITY_TEST_NOT_FOUND", message: "Entry not found" });
  throw new ConflictException({ code: "IDENTITY_TEST_ENDED", message: "This identity check has already ended" });
}
