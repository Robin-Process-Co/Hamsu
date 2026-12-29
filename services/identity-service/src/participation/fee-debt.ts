import { query, queryOn, withTransaction } from "../db";

/**
 * What identity knows of the platform-fee debts recorded by competition-service (Decision D-289).
 * The contract is in Docs/proposals/trading-party-identity.md §4.3.
 */
export const DEBT_POSTED = "fee.debt_posted";
export const DEBT_CLOSED = "fee.debt_closed";

/** The numbers of the contract. Fixed here: a longer limit would let an unnoticed outage hide a debt. */
export const FEE_DEBT_POLICY = {
  /** Pause between two comparisons with the publisher's snapshot. */
  compareSeconds: 60,
  /** From this age of the last complete comparison on, the state counts as unknown. */
  unknownAfterSeconds: 900,
  /** How far the clocks of the two databases may differ when the age of a snapshot is checked. */
  clockToleranceSeconds: 30,
} as const;

/** One revision of a debt, as an event or a snapshot row gives it. */
export type FeeDebt = {
  debt_id: string;
  party_id: string;
  /** Null only for a closing event, which does not carry it. */
  side: "organizer" | "participant" | null;
  revision: number;
  due_at: string | null;
  restriction_paused: boolean;
  closed_as: "settled" | "cancelled" | null;
  closed_at: string | null;
  occurred_at: string;
};
export type FeeDebtSnapshot = { snapshotAt: string; debts: FeeDebt[] };

/** Names the field, never its value. */
export class FeeDebtInvalid extends Error {
  constructor(field: string) {
    super(`FEE_DEBT_INVALID: ${field}`);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UTC = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,9})?Z$/;

const isUtc = (value: unknown): value is string => typeof value === "string" && UTC.test(value) && !Number.isNaN(Date.parse(value));
export function utcTime(value: unknown, field: string): string {
  if (!isUtc(value)) throw new FeeDebtInvalid(field);
  return value;
}

/**
 * Reads one revision and refuses everything the contract does not allow: a refused debt is never
 * taken as "no debt". `kind` tells which fields must be there.
 */
export function readFeeDebt(value: unknown, kind: "posted" | "closed" | "snapshot"): FeeDebt {
  const row = (value ?? {}) as Record<string, unknown>;
  const id = (field: string) => {
    const v = row[field];
    if (typeof v !== "string" || !UUID.test(v)) throw new FeeDebtInvalid(field);
    return v.toLowerCase();
  };
  const revision = row.revision;
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1) throw new FeeDebtInvalid("revision");
  const head = { debt_id: id("debt_id"), party_id: id("party_id"), revision };

  const closing = kind === "closed" || (kind === "snapshot" && row.closed_as !== null && row.closed_as !== undefined);
  const closedAs = row.closed_as;
  if (closing && closedAs !== "settled" && closedAs !== "cancelled") throw new FeeDebtInvalid("closed_as");
  const closed = closing
    ? { closed_as: closedAs as "settled" | "cancelled", closed_at: utcTime(row.closed_at, "closed_at") }
    : { closed_as: null, closed_at: null };
  if (kind === "closed") {
    return { ...head, ...closed, side: null, due_at: null, restriction_paused: false, occurred_at: closed.closed_at as string };
  }

  const side = row.side;
  if (side !== "organizer" && side !== "participant") throw new FeeDebtInvalid("side");
  const paused = row.restriction_paused;
  if (typeof paused !== "boolean") throw new FeeDebtInvalid("restriction_paused");
  // Null has to be said; a missing due time is an error of the publisher.
  const due = row.due_at === null ? null : utcTime(row.due_at, "due_at");
  if (due === null && !paused && !closing) throw new FeeDebtInvalid("due_at");
  return { ...head, ...closed, side, due_at: due, restriction_paused: paused, occurred_at: utcTime(row.occurred_at, "occurred_at") };
}

const ROWS = `jsonb_to_recordset($1::jsonb) AS x(debt_id uuid, party_id uuid, side text, revision bigint, due_at timestamptz,
  restriction_paused boolean, closed_as text, closed_at timestamptz, occurred_at timestamptz)`;

/**
 * Keeps the highest revision of each debt; an equal or lower one changes nothing, so events may be
 * repeated or arrive in any order. Rows are written in one order, so two writers cannot block each other.
 */
export async function recordFeeDebts(debts: FeeDebt[], on: typeof query = query): Promise<number> {
  const { rowCount } = await on(
    `INSERT INTO fee_debt AS d (debt_id, party_id, side, revision, due_at, restriction_paused, closed_as, closed_at, occurred_at)
     SELECT debt_id, party_id, side, revision, due_at, restriction_paused, closed_as, closed_at, occurred_at FROM ${ROWS} ORDER BY debt_id
     ON CONFLICT (debt_id) DO UPDATE SET
       party_id = EXCLUDED.party_id, side = COALESCE(EXCLUDED.side, d.side), revision = EXCLUDED.revision,
       due_at = CASE WHEN EXCLUDED.closed_as IS NULL THEN EXCLUDED.due_at ELSE COALESCE(EXCLUDED.due_at, d.due_at) END,
       restriction_paused = EXCLUDED.restriction_paused, closed_as = EXCLUDED.closed_as, closed_at = EXCLUDED.closed_at,
       occurred_at = EXCLUDED.occurred_at, recorded_at = NOW()
     WHERE EXCLUDED.revision > d.revision`,
    [JSON.stringify(debts)],
  );
  return rowCount;
}

/**
 * One comparison with the publisher: applies its complete snapshot and records that the model was
 * right when the read began, or at the time of the snapshot if that is earlier. A snapshot from before
 * the read began is an old state that a cache or a lagging copy gave, whatever it holds: it is refused.
 * So is one from the future, which would hide such a lag. A debt known here that a later snapshot leaves out, or gives with a lower
 * revision, means that the snapshot is not the publisher's whole state; then nothing is applied.
 * A failure leaves the time of the last comparison as it is, so the state ages into unknown.
 */
export async function compareFeeDebts(fetchSnapshot: () => Promise<FeeDebtSnapshot>): Promise<{ ok: true; changed: number } | { ok: false; code: string }> {
  try {
    const begun = (await query<{ at: string }>(`SELECT clock_timestamp()::text AS at`)).rows[0].at;
    const snapshot = await fetchSnapshot();
    const { rows } = await query<{ current: boolean }>(
      `SELECT $1::timestamptz BETWEEN $2::timestamptz - t.span AND clock_timestamp() + t.span AS current
         FROM (SELECT make_interval(secs => $3::float8) AS span) t`,
      [snapshot.snapshotAt, begun, FEE_DEBT_POLICY.clockToleranceSeconds],
    );
    if (!rows[0].current) throw Object.assign(new Error("not current"), { feeDebtCode: "FEE_DEBT_SNAPSHOT_NOT_CURRENT" });
    const changed = await withTransaction(async (client) => {
      const on = queryOn(client);
      const written = await recordFeeDebts(snapshot.debts, on);
      const { rowCount } = await on(
        `SELECT 1 FROM fee_debt d WHERE d.occurred_at < $2::timestamptz
           AND NOT EXISTS (SELECT 1 FROM ${ROWS} WHERE x.debt_id = d.debt_id AND x.revision >= d.revision) LIMIT 1`,
        [JSON.stringify(snapshot.debts), snapshot.snapshotAt],
      );
      if (rowCount > 0) throw Object.assign(new Error("incomplete"), { feeDebtCode: "FEE_DEBT_SNAPSHOT_INCOMPLETE" });
      await on(
        `UPDATE fee_debt_sync SET compared_at = GREATEST(compared_at, LEAST($1::timestamptz, $2::timestamptz)), last_attempt_at = clock_timestamp(), last_error = NULL`,
        [begun, snapshot.snapshotAt],
      );
      return written;
    });
    return { ok: true, changed };
  } catch (err) {
    const known = (err as { feeDebtCode?: unknown }).feeDebtCode;
    const code = typeof known === "string" ? known : err instanceof FeeDebtInvalid ? "FEE_DEBT_SNAPSHOT_INVALID" : "FEE_DEBT_COMPARISON_FAILED";
    await query(`UPDATE fee_debt_sync SET last_attempt_at = clock_timestamp(), last_error = $1`, [code]).catch(() => undefined);
    return { ok: false, code };
  }
}

/**
 * Why the debts of a canonical party close both roles, or null. A debt recorded for a party that was
 * joined to this one counts as its own. An unknown state is never reported as an overdue debt, not even
 * when an overdue one is on record: it may have been paid since.
 */
export async function feeDebtReason(partyId: string, on: typeof query = query): Promise<"FEE_DEBT_UNKNOWN" | "FEE_DEBT_OVERDUE" | null> {
  const { rows } = await on<{ known: boolean; overdue: boolean }>(
    `WITH RECURSIVE ids (id) AS (
       SELECT $1::uuid
       UNION
       SELECT m.recorded_id FROM trading_party_mapping m JOIN ids ON m.canonical_party_id = ids.id
     ) SELECT
       COALESCE((SELECT s.compared_at > clock_timestamp() - make_interval(secs => $2::float8) FROM fee_debt_sync s), FALSE) AS known,
       EXISTS (SELECT 1 FROM fee_debt d JOIN ids ON ids.id = d.party_id
               WHERE d.closed_as IS NULL AND NOT d.restriction_paused AND d.due_at < clock_timestamp()) AS overdue`,
    [partyId, FEE_DEBT_POLICY.unknownAfterSeconds],
  );
  if (!rows[0].known) return "FEE_DEBT_UNKNOWN";
  return rows[0].overdue ? "FEE_DEBT_OVERDUE" : null;
}
