import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { query, type Db } from "../infra/db";
import { badRequest, conflict } from "../infra/errors";
import { enqueueEvent } from "../infra/outbox";
import { loadCompetition, lockCompetition, type Clock, type ClockFn } from "./store";

/**
 * Platform-fee debts (Decisions D-282, D-288, D-289; determinations TD-039, TD-048). The contract
 * with the reader is `Docs/proposals/trading-party-identity.md` §4.3.
 *
 * - A debt belongs to one liable party of one allocation and keeps its id for its whole life.
 * - It is recorded when the transaction is established. What establishes a transaction is not
 *   decided here: the caller states the time of establishment. The payment period is the one the
 *   opportunity announced with its fee conditions (D-033, D-155); no period is assumed here.
 * - Every change is the next revision, kept as history and announced: `fee.debt_posted` for a
 *   debt that is open, `fee.debt_closed` for one that closed. A reader keeps the highest revision.
 * - It carries no amount and no name. Whether a debt is overdue is decided by the reader from
 *   `due_at`; nothing here restricts anybody.
 * - Recording a debt issues no invoice and needs none: while invoice issuance is disabled the
 *   debt stands on the invoice obligation (D-205, TD-043).
 */
export const DEBT_POSTED = "fee.debt_posted";
export const DEBT_CLOSED = "fee.debt_closed";

type LiableSide = "organizer" | "winning_participant";
type DebtCause = "transaction_established" | "payment_confirmed" | "confirmation_withdrawn";
type DebtRow = {
  debt_id: string; liable_party_id: string; liable_side: LiableSide; revision: string; due_at: Date | null;
  restriction_paused: boolean; closed_as: "settled" | "cancelled" | null; closed_at: Date | null; occurred_at: Date;
};
type DebtState = { dueAt: string | null; paused: boolean; closedAs: "settled" | "cancelled" | null };
/** A bound period in hours, as fee conditions store their decimals. */
const PERIOD = /^\d{1,15}(\.\d{1,8})?$/;

const DEBT_COLUMNS = "debt_id, liable_party_id, liable_side, revision::text, due_at, restriction_paused, closed_as, closed_at, occurred_at";
/** The reader's name of the side. */
const sideName = (side: LiableSide) => (side === "organizer" ? "organizer" : "participant");
const iso = (value: Date | null) => (value === null ? null : value.toISOString());

/** A revision is never dated before the one it follows, whatever clock the caller has. */
const notBefore = (clock: Clock, earlier: Date | null) => (earlier !== null && earlier.getTime() > Number(clock.ms) ? earlier.toISOString() : clock.iso);

async function announce(db: PoolClient, debt: { debtId: string; partyId: string; side: LiableSide; revision: number }, state: DebtState, occurredAt: string): Promise<void> {
  const head = { debt_id: debt.debtId, party_id: debt.partyId, revision: debt.revision };
  await enqueueEvent(db, {
    // Written as literals: the test of the queue bindings reads the event types from this line.
    eventType: state.closedAs ? "fee.debt_closed" : "fee.debt_posted",
    aggregateId: debt.debtId,
    actorId: "system",
    payload: state.closedAs
      ? { ...head, closed_as: state.closedAs, closed_at: occurredAt }
      : { ...head, side: sideName(debt.side), due_at: state.dueAt, restriction_paused: state.paused, occurred_at: occurredAt },
  });
}

async function writeRevision(
  db: PoolClient, debtId: string, revision: number, cause: DebtCause, state: DebtState, occurredAt: string, sourceEventId: string | null,
): Promise<void> {
  await query(
    `INSERT INTO fee_debt_revision (debt_id, revision, cause, due_at, restriction_paused, closed_as, closed_at, occurred_at, source_event_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [debtId, revision, cause, state.dueAt, state.paused, state.closedAs, state.closedAs ? occurredAt : null, occurredAt, sourceEventId],
    db,
  );
}

/** The next revision of a debt whose row the caller has locked. */
async function revise(db: PoolClient, debt: DebtRow, state: DebtState, cause: DebtCause, clock: Clock, sourceEventId: string | null): Promise<void> {
  const occurredAt = notBefore(clock, debt.occurred_at);
  const revision = Number(debt.revision) + 1;
  await query(
    `UPDATE fee_debt SET revision = $2, due_at = $3, restriction_paused = $4, closed_as = $5, closed_at = $6, occurred_at = $7 WHERE debt_id = $1`,
    [debt.debt_id, revision, state.dueAt, state.paused, state.closedAs, state.closedAs ? occurredAt : null, occurredAt],
    db,
  );
  await writeRevision(db, debt.debt_id, revision, cause, state, occurredAt, sourceEventId);
  await announce(db, { debtId: debt.debt_id, partyId: debt.liable_party_id, side: debt.liable_side, revision }, state, occurredAt);
}

export type EstablishmentInput = {
  allocationId: string;
  /** When the transaction was established, UTC. */
  establishedAt: string;
  /** The event that stated the establishment, when there was one. */
  sourceEventId: string | null;
};

/**
 * Records the fee debt of every liable party of an established allocation, once. A repeat records
 * nothing and announces nothing: the debts that exist are returned as `existing`, whatever times
 * the repeat states.
 *
 * The liable parties are those of the allocation's invoices, or of its open invoice obligations
 * while issuance is disabled. A party whose invoice is already settled gets its debt and its
 * closing in the same transaction, so that the reader never sees it open.
 *
 * Refused, with nothing recorded: an allocation that was released or superseded, one that does not
 * have a fee record for both sides, and one whose opportunity announced no payment period.
 *
 * Open, and to be settled before this function gets a caller: nothing cancels a debt. If an
 * established allocation can still be released, its obligation closed or its invoice voided, the
 * debt has to close as `cancelled` with it, or it would bar the party for good.
 */
export async function postEstablishedDebts(db: PoolClient, input: EstablishmentInput, clock: Clock): Promise<{ posted: string[]; existing: string[] }> {
  const establishedMs = Date.parse(input.establishedAt);
  if (!Number.isFinite(establishedMs)) throw badRequest("FEE_DEBT_TIMES_INVALID", "The time of establishment is not a time");
  const known = (await query<{ opportunity_id: string }>("SELECT opportunity_id FROM allocation WHERE allocation_id = $1", [input.allocationId], db))[0];
  if (!known) throw new Error("Allocation is not known yet");
  // The lock of every writer of this competition, so a settlement and this record see each other.
  await lockCompetition(db, known.opportunity_id);
  const allocation = (await query<{ status: string }>("SELECT status FROM allocation WHERE allocation_id = $1 FOR UPDATE", [input.allocationId], db))[0];
  if (allocation.status === "released" || allocation.status === "superseded") {
    throw conflict("ALLOCATION_NOT_ESTABLISHABLE", "A released or superseded allocation has no established transaction");
  }

  const existing = await query<{ debt_id: string; liable_side: LiableSide }>("SELECT debt_id, liable_side FROM fee_debt WHERE allocation_id = $1", [input.allocationId], db);
  const liable = await query<{ liable_side: LiableSide; liable_party_id: string; settled: boolean }>(
    `SELECT i.liable_side, i.liable_party_id, i.status = 'settled' AS settled
       FROM invoice i WHERE i.allocation_id = $1 AND i.status <> 'voided'
     UNION ALL
     SELECT o.liable_side, o.liable_party_id, FALSE
       FROM invoice_obligation o
      WHERE o.allocation_id = $1 AND o.invoice_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM invoice_obligation_closure c WHERE c.obligation_id = o.obligation_id)
     ORDER BY 1`,
    [input.allocationId],
    db,
  );
  // Both sides owe a fee (D-109). One side without a fee record is a fault to look at, not a debt to leave out.
  const sides = new Set([...liable, ...existing].map((row) => row.liable_side));
  if (!sides.has("organizer") || !sides.has("winning_participant")) {
    throw conflict("FEE_RECORD_MISSING", "The allocation does not have a fee record for both sides");
  }
  const owing = liable.filter((party) => !existing.some((e) => e.liable_side === party.liable_side));
  const existingIds = existing.map((e) => e.debt_id);
  if (owing.length === 0) return { posted: [], existing: existingIds };

  const hours = (await loadCompetition(db, known.opportunity_id))?.feeConditions?.paymentDeadlineHours ?? null;
  if (hours === null || !PERIOD.test(hours) || !(Number(hours) > 0)) {
    throw conflict("PAYMENT_PERIOD_NOT_BOUND", "The opportunity announced no payment period for its fees");
  }
  // A period beyond what a date can hold is no usable period either: refused by name, not by a range error.
  const due = new Date(establishedMs + Math.round(Number(hours) * 3_600_000));
  if (Number.isNaN(due.getTime())) throw conflict("PAYMENT_PERIOD_NOT_BOUND", "The opportunity announced no usable payment period for its fees");
  const establishedAt = new Date(establishedMs).toISOString();
  const open: DebtState = { dueAt: due.toISOString(), paused: false, closedAs: null };
  const posted: string[] = [];
  for (const party of owing) {
    const debtId = randomUUID();
    await query(
      `INSERT INTO fee_debt (debt_id, allocation_id, liable_party_id, liable_side, established_at, revision, due_at, restriction_paused, occurred_at)
       VALUES ($1, $2, $3, $4, $5, 1, $6, FALSE, $7)`,
      [debtId, input.allocationId, party.liable_party_id, party.liable_side, establishedAt, open.dueAt, clock.iso],
      db,
    );
    await writeRevision(db, debtId, 1, "transaction_established", open, clock.iso, input.sourceEventId);
    await announce(db, { debtId, partyId: party.liable_party_id, side: party.liable_side, revision: 1 }, open, clock.iso);
    if (party.settled) await followInvoiceSettlement(db, input.allocationId, party.liable_side, true, "payment_confirmed", clock, input.sourceEventId);
    posted.push(debtId);
  }
  return { posted, existing: existingIds };
}

/**
 * Keeps the debt of an invoice in step with the invoice's settlement (Decision D-177): settled closes
 * it, and a settled invoice that is unpaid again after a withdrawn confirmation opens it again, with
 * the due time it had. An invoice without a debt, and a cancelled debt, are left as they are.
 */
export async function followInvoiceSettlement(
  db: PoolClient, allocationId: string, side: LiableSide, settled: boolean, cause: "payment_confirmed" | "confirmation_withdrawn", clock: Clock, sourceEventId: string | null,
): Promise<void> {
  const debt = (await query<DebtRow>(`SELECT ${DEBT_COLUMNS} FROM fee_debt WHERE allocation_id = $1 AND liable_side = $2 FOR UPDATE`, [allocationId, side], db))[0];
  if (!debt) return;
  if (settled && debt.closed_as === null) {
    await revise(db, debt, { dueAt: iso(debt.due_at), paused: debt.restriction_paused, closedAs: "settled" }, cause, clock, sourceEventId);
  } else if (!settled && debt.closed_as === "settled") {
    await revise(db, debt, { dueAt: iso(debt.due_at), paused: debt.restriction_paused, closedAs: null }, cause, clock, sourceEventId);
  }
}

export type SnapshotDebt = {
  debt_id: string; party_id: string; side: "organizer" | "participant"; revision: number; due_at: string | null;
  restriction_paused: boolean; closed_as: "settled" | "cancelled" | null; closed_at: string | null; occurred_at: string;
};
export type FeeDebtSnapshotPage = { snapshot_at: string; debts: SnapshotDebt[]; next_cursor: string | null };

export const SNAPSHOT_PAGE_SIZE = 500;
const UTC = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const writeCursor = (snapshotAt: string, lastDebtId: string) => Buffer.from(`${snapshotAt}|${lastDebtId}`, "utf8").toString("base64url");
function readCursor(cursor: string): { snapshotAt: string; after: string } {
  const [snapshotAt, after, ...rest] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
  if (rest.length > 0 || !UTC.test(snapshotAt ?? "") || !Number.isFinite(Date.parse(snapshotAt)) || !UUID.test(after ?? "")) {
    throw badRequest("CURSOR_INVALID", "The cursor is not one of this snapshot");
  }
  return { snapshotAt, after };
}

/**
 * One page of every debt, closed ones included, each with the revision it had at `snapshot_at`.
 *
 * The first page fixes `snapshot_at`; the cursor carries it, and the later pages answer from the
 * history for that same instant, so a change made between two pages moves nothing. A revision
 * dated before `snapshot_at` whose transaction had not committed when a page was read is missing
 * from that snapshot; the reader refuses such a snapshot once it knows the revision and asks again.
 */
export async function feeDebtSnapshot(db: Db, cursor: string | null, clockFn: ClockFn, pageSize: number = SNAPSHOT_PAGE_SIZE): Promise<FeeDebtSnapshotPage> {
  const from = cursor === null ? null : readCursor(cursor);
  const snapshotAt = from?.snapshotAt ?? (await clockFn(db)).iso;
  const rows = await query<DebtRow>(
    `SELECT DISTINCT ON (r.debt_id) r.debt_id, d.liable_party_id, d.liable_side, r.revision::text, r.due_at, r.restriction_paused,
            r.closed_as, r.closed_at, r.occurred_at
       FROM fee_debt_revision r JOIN fee_debt d ON d.debt_id = r.debt_id
      WHERE r.occurred_at <= $1::timestamptz AND ($2::uuid IS NULL OR r.debt_id > $2::uuid)
      ORDER BY r.debt_id, r.revision DESC
      LIMIT $3`,
    [snapshotAt, from?.after ?? null, pageSize + 1],
    db,
  );
  const page = rows.slice(0, pageSize);
  return {
    snapshot_at: snapshotAt,
    debts: page.map((r) => ({
      debt_id: r.debt_id, party_id: r.liable_party_id, side: sideName(r.liable_side), revision: Number(r.revision), due_at: iso(r.due_at),
      restriction_paused: r.restriction_paused, closed_as: r.closed_as, closed_at: iso(r.closed_at), occurred_at: r.occurred_at.toISOString(),
    })),
    next_cursor: rows.length > pageSize ? writeCursor(snapshotAt, page[page.length - 1].debt_id) : null,
  };
}
