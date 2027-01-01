import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { query, queryOn, withTransaction } from "../db";
import { registeredWithTestTexts } from "../legal/legal-text";
import { mayRegister } from "../registration-limit";

export const MAX_TEST_DAYS = 30;
type Environment = Record<string, string | undefined>;

/**
 * Whether listed test accounts may take part (D-299): on Stage only, and only with the exact word. It opens nothing for
 * an account that is not listed.
 */
export function syntheticParticipationOpen(env: Environment = process.env): boolean {
  return env.HAMSU_APP_ENV === "stage" && env.SYNTHETIC_PARTICIPATION_ENABLED === "true";
}

/** A start with the switch on outside Stage, or with any other word, is a mistake that must not run. */
export function requireSyntheticSetting(env: Environment = process.env): void {
  const set = env.SYNTHETIC_PARTICIPATION_ENABLED;
  if (set === undefined || set === "false" || syntheticParticipationOpen(env)) return;
  throw new Error("SYNTHETIC_PARTICIPATION_ENABLED may be true on Stage only, and is false everywhere else");
}

/**
 * Whether the account counts as a test account now, and whether the Super Admin verified it as a test (D-362). Asked for
 * every decision, so both end with the entry, and at once when the switch is off.
 */
export async function testStanding(userAccountId: string, on: typeof query = query): Promise<{ listed: boolean; verified: boolean }> {
  if (!syntheticParticipationOpen()) return { listed: false, verified: false };
  const { rows } = await on<{ verified: boolean }>(
    `SELECT test_verified_at IS NOT NULL AS verified FROM synthetic_test_account
     WHERE user_account_id = $1 AND ended_at IS NULL AND ends_at > clock_timestamp()
     ORDER BY added_at DESC LIMIT 1`, [userAccountId]);
  return { listed: rows.length > 0, verified: rows[0]?.verified === true };
}

/**
 * Whether the one person who holds this party is a listed test account now. For a command that names a party and not a
 * session: only `true` lets it go on where it is for test data alone. False for a company, a joined or unknown party and
 * a holder that is not active or not clear; a failed read throws.
 */
export async function isTestParty(partyId: string): Promise<boolean> {
  if (!syntheticParticipationOpen()) return false;
  const { rows } = await query<{ id: string; status: string }>(
    `SELECT u.user_account_id AS id, u.status FROM user_account u
     JOIN trading_party p ON p.trading_party_id = u.trading_party_id AND p.party_type = 'natural_person'
     WHERE u.trading_party_id = $1 AND NOT EXISTS (SELECT 1 FROM trading_party_mapping m WHERE m.recorded_id = p.trading_party_id)`, [partyId]);
  return rows.length === 1 && rows[0].status === "active" && (await testStanding(rows[0].id)).listed;
}

/** Listed now or ever, whatever the switch says: nothing about such an account is ever sent to an identity provider. */
export async function isTestAccount(userAccountId: string, on: typeof query = query): Promise<boolean> {
  const { rows } = await on<{ known: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM synthetic_test_account WHERE user_account_id = $1) AS known`, [userAccountId]);
  return rows[0].known;
}

/** What a page shows beside the real status of such an account. */
export type TestMark = { current: boolean; endsAt: string; testVerifiedAt: string | null };

/** Null for an account that was never listed. The mark stays after the end, and with the switch off it is not current. */
export async function testMark(userAccountId: string): Promise<TestMark | null> {
  const { rows: [row] } = await query<{ current: boolean; ends_at: Date; test_verified_at: Date | null }>(
    `SELECT ended_at IS NULL AND ends_at > clock_timestamp() AS current, LEAST(ended_at, ends_at) AS ends_at, test_verified_at
     FROM synthetic_test_account WHERE user_account_id = $1
     ORDER BY current DESC, synthetic_test_account.added_at DESC LIMIT 1`, [userAccountId]);
  return row ? {
    current: row.current && syntheticParticipationOpen(), endsAt: row.ends_at.toISOString(), testVerifiedAt: row.test_verified_at?.toISOString() ?? null,
  } : null;
}

type Row = {
  id: string; user_account_id: string; reason: string; added_by: string; added_at: Date; ends_at: Date;
  test_verified_at: Date | null; test_verified_by: string | null; test_verify_reason: string | null;
  ended_at: Date | null; ended_by: string | null; end_reason: string | null; current: boolean;
};
const COLUMNS = `synthetic_test_account_id AS id, user_account_id, reason, added_by, added_at, ends_at,
  test_verified_at, test_verified_by, test_verify_reason, ended_at, ended_by, end_reason,
  (ended_at IS NULL AND ends_at > clock_timestamp()) AS current`;
const entry = (row: Row) => ({
  id: row.id, userAccountId: row.user_account_id, reason: row.reason, current: row.current,
  addedBy: row.added_by, addedAt: row.added_at.toISOString(), endsAt: row.ends_at.toISOString(),
  testVerifiedBy: row.test_verified_by, testVerifiedAt: row.test_verified_at?.toISOString() ?? null, testVerifyReason: row.test_verify_reason,
  endedBy: row.ended_by, endedAt: row.ended_at?.toISOString() ?? null, endReason: row.end_reason,
});
const written = (reason: string) => {
  if (!reason.trim()) throw new BadRequestException({ code: "VALIDATION", message: "Reason required", field: "reason" });
  return reason.trim();
};

/** The newest 200 entries, and whether they have an effect on this server now. */
export async function testAccounts() {
  const { rows } = await query<Row>(`SELECT ${COLUMNS} FROM synthetic_test_account ORDER BY added_at DESC, synthetic_test_account_id LIMIT 200`);
  return { open: syntheticParticipationOpen(), maxDays: MAX_TEST_DAYS, entries: rows.map(entry) };
}

/**
 * Lists an account. Only one whose mailbox is a test mailbox of this server, as for registration: any other may belong to
 * a real person, also when it was registered before that limit. It was also registered with the test texts. One that has begun a verification, was asked about at a
 * provider or consented to it is refused too, unless it was listed before.
 */
export async function addTestAccount(operatorId: string, input: { userAccountId: string; days: number; reason: string }) {
  const reason = written(input.reason);
  if (!syntheticParticipationOpen()) {
    throw new ConflictException({ code: "TEST_ACCOUNTS_CLOSED", message: "Test accounts are not open on this server" });
  }
  return withTransaction(async (client) => {
    // A provider attempt references this row, so none can begin between the check below and the entry.
    const account = await client.query<{ email: string }>(
      `SELECT email FROM user_account WHERE user_account_id = $1 FOR UPDATE`, [input.userAccountId]);
    if (!account.rows[0]) throw new NotFoundException({ code: "ACCOUNT_NOT_FOUND", message: "Account not found" });
    const { rows: [state] } = await client.query<{ listed: boolean; current: boolean; real: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM synthetic_test_account WHERE user_account_id = $1) AS listed,
              EXISTS (SELECT 1 FROM synthetic_test_account WHERE user_account_id = $1 AND ended_at IS NULL AND ends_at > clock_timestamp()) AS current,
              (EXISTS (SELECT 1 FROM verification_case WHERE user_account_id = $1)
                OR EXISTS (SELECT 1 FROM provider_call_attempt WHERE user_account_id = $1)
                OR EXISTS (SELECT 1 FROM identity_test_window WHERE user_account_id = $1)
                OR EXISTS (SELECT 1 FROM identity_consent_acceptance WHERE user_account_id = $1)) AS real`, [input.userAccountId]);
    if (state.current) throw new ConflictException({ code: "TEST_ACCOUNT_LISTED", message: "This account is already listed" });
    if (!mayRegister(account.rows[0].email)) {
      throw new ConflictException({ code: "TEST_ACCOUNT_REFUSED", message: "The mailbox of this account is not a test mailbox of this server" });
    }
    if (!(await registeredWithTestTexts(input.userAccountId, queryOn(client)))) {
      throw new ConflictException({ code: "TEST_ACCOUNT_REFUSED", message: "This account was not registered with the test texts" });
    }
    if (!state.listed && state.real) {
      throw new ConflictException({ code: "TEST_ACCOUNT_REFUSED", message: "This account has begun an identity verification and may belong to a real person" });
    }
    const { rows } = await client.query<Row>(
      `INSERT INTO synthetic_test_account (user_account_id, reason, added_by, added_at, ends_at)
       SELECT $1, $2, $3, t.now, t.now + make_interval(days => $4) FROM (SELECT clock_timestamp() AS now) t RETURNING ${COLUMNS}`,
      [input.userAccountId, reason, operatorId, input.days]);
    return entry(rows[0]);
  });
}

/**
 * The Super Admin's test verification of a listed person (D-362). It asks no provider, writes no verification case and
 * records no identifier: the party it creates is known by nothing but this account. Companies have none.
 */
export async function verifyTestAccount(operatorId: string, id: string, given: string) {
  const reason = written(given);
  if (!syntheticParticipationOpen()) {
    throw new ConflictException({ code: "TEST_ACCOUNTS_CLOSED", message: "Test accounts are not open on this server" });
  }
  return withTransaction(async (client) => {
    const { rows: [known] } = await client.query<Row>(
      `SELECT ${COLUMNS} FROM synthetic_test_account WHERE synthetic_test_account_id = $1 FOR UPDATE`, [id]);
    if (!known) throw new NotFoundException({ code: "TEST_ACCOUNT_NOT_FOUND", message: "Entry not found" });
    if (!known.current) throw new ConflictException({ code: "TEST_ACCOUNT_ENDED", message: "This entry has already ended" });
    if (known.test_verified_at) throw new ConflictException({ code: "TEST_ACCOUNT_VERIFIED", message: "This entry is already verified as a test" });
    const { rows: [account] } = await client.query<{ account_category: string; status: string; trading_party_id: string | null }>(
      `SELECT account_category, status, trading_party_id FROM user_account WHERE user_account_id = $1 FOR UPDATE`, [known.user_account_id]);
    if (account.account_category === "legal_entity_operator") {
      throw new ConflictException({ code: "TEST_VERIFICATION_PERSONS_ONLY", message: "Only a person can be verified as a test" });
    }
    if (account.status !== "active") throw new ConflictException({ code: "ACCOUNT_NOT_ACTIVE", message: "The account is not active" });
    if (!account.trading_party_id) {
      await client.query(
        `WITH party AS (INSERT INTO trading_party (party_type) VALUES ('natural_person') RETURNING trading_party_id)
         UPDATE user_account SET trading_party_id = (SELECT trading_party_id FROM party) WHERE user_account_id = $1`, [known.user_account_id]);
    }
    const { rows } = await client.query<Row>(
      `UPDATE synthetic_test_account SET test_verified_at = clock_timestamp(), test_verified_by = $2, test_verify_reason = $3
       WHERE synthetic_test_account_id = $1 RETURNING ${COLUMNS}`, [id, operatorId, reason]);
    return entry(rows[0]);
  });
}

/** Ends an entry at once. Possible on every server and with the switch off. */
export async function endTestAccount(operatorId: string, id: string, reason: string) {
  const { rows } = await query<Row>(
    `UPDATE synthetic_test_account SET ended_at = clock_timestamp(), ended_by = $2, end_reason = $3
     WHERE synthetic_test_account_id = $1 AND ended_at IS NULL RETURNING ${COLUMNS}`, [id, operatorId, written(reason)]);
  if (rows[0]) return entry(rows[0]);
  const known = await query(`SELECT 1 FROM synthetic_test_account WHERE synthetic_test_account_id = $1`, [id]);
  if (!known.rowCount) throw new NotFoundException({ code: "TEST_ACCOUNT_NOT_FOUND", message: "Entry not found" });
  throw new ConflictException({ code: "TEST_ACCOUNT_ENDED", message: "This entry has already ended" });
}
