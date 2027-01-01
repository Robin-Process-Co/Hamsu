import { createHash, randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { Frac, mustNumeric, parseDecimal } from "../domain/decimal";
import { parseSchedule, selectTier, volumeWindow, VOLUME_TIME_ZONE, type Tier } from "../domain/tiered";
import { query, withTransaction, type Db } from "../infra/db";
import { badRequest, conflict, requireUuid } from "../infra/errors";
import type { EventHandler } from "../infra/amqp";
import { enqueueEvent } from "../infra/outbox";
import { syntheticOnly } from "../infra/synthetic-only";
import { followInvoiceSettlement } from "./fee-debt";
import { dbClock, lockCompetition, type Clock, type ClockFn } from "./store";

/**
 * Settled-volume ledger for the Tiered tariff (Decisions D-028, D-029, D-166 to D-170;
 * `Docs/proposals/FEE-tiered-settled-volume.md`).
 *
 * - A trading party is credited with an allocation's amount when the competition is
 *   `Closed, allocated` and that party's own fee invoice is fully settled under an
 *   authorized confirmation. The two liable parties qualify independently.
 * - The party is the identity service's party id: the same for all of its representatives
 *   and for its organizer and participant roles. No other identity is derived here.
 * - Rows are appended, never changed. A correction is a reversal row, written when
 *   contract-service announces that a confirmation was withdrawn (D-175, D-177).
 * - A row counts from the Tehran day after it is recorded, so a tier never moves during a day.
 * - Writers of one competition are serialized by the competition lock, and writers and tier
 *   determinations of one party by the party lock, so neither a credit nor a day's evidence
 *   can be lost between two transactions.
 * - An incomplete ledger is not a zero volume: it holds the allocation.
 */

type Side = "organizer" | "winning_participant";

/** Serializes ledger writes and tier determinations of one party, so a write that is in flight at midnight is seen. */
export async function lockParties(db: PoolClient, partyIds: Iterable<string>): Promise<void> {
  // Always in the same order, so two transactions that need the same parties cannot wait on each other.
  for (const id of [...new Set(partyIds)].sort()) {
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 166))", [id]);
  }
}

/**
 * The recording time of a new ledger row, taken under the party lock. It is never earlier
 * than a determination of the party that could not see the row: a write that was in flight
 * while a day's tier was determined is recorded after that determination and counts from
 * the next day, so stored evidence always lists every row recorded before its cutoff.
 */
const RECORDED_AT = (clockParam: string, partyParam: string) =>
  `GREATEST(${clockParam}::timestamptz, COALESCE((SELECT max(d.determined_at) FROM party_tier_determination d WHERE d.trading_party_id = ${partyParam}), ${clockParam}::timestamptz))`;

const UNWITHDRAWN = "NOT EXISTS (SELECT 1 FROM volume_correction c WHERE c.payment_confirmation_id = s.payment_confirmation_id)";
/** One confirmation counts per invoice: the earliest in force, the one that decides its settlement time. */
const EARLIEST_IN_FORCE = `NOT EXISTS (SELECT 1 FROM invoice_settlement s2
   WHERE s2.invoice_id = s.invoice_id AND s2.payment_confirmation_id <> s.payment_confirmation_id
     AND NOT EXISTS (SELECT 1 FROM volume_correction c2 WHERE c2.payment_confirmation_id = s2.payment_confirmation_id)
     AND (s2.confirmed_at, s2.payment_confirmation_id) < (s.confirmed_at, s.payment_confirmation_id))`;
const LIVE_CREDIT = `e.entry_type <> 'reversal' AND NOT EXISTS (SELECT 1 FROM party_volume_entry r WHERE r.reverses_entry_id = e.entry_id)`;

type Qualifying = {
  invoice_id: string; allocation_id: string; opportunity_id: string; liable_party_id: string; liable_side: Side;
  amount: string; closed_allocated_at: Date; payment_confirmation_id: string; confirmed_at: Date; source_event_id: string | null;
};

/**
 * Invoices whose two conditions hold and that have no live credit yet. Only a finalized
 * allocation of an IRR competition qualifies; a released or superseded one never does.
 */
async function qualifyingInvoices(db: Db, where: string, params: unknown[]): Promise<Qualifying[]> {
  return query<Qualifying>(
    `SELECT i.invoice_id, i.allocation_id, i.opportunity_id, i.liable_party_id, i.liable_side,
            (a.accepted_quantity * a.unit_price)::text AS amount, co.closed_allocated_at,
            s.payment_confirmation_id, s.confirmed_at, s.source_event_id
       FROM invoice i
       JOIN allocation a ON a.allocation_id = i.allocation_id AND a.status = 'finalized'
       JOIN competition_opportunity co ON co.opportunity_id = i.opportunity_id
        AND co.outcome = 'closed_allocated' AND co.closed_allocated_at IS NOT NULL AND co.transaction_currency = 'IRR'
       JOIN invoice_settlement s ON s.invoice_id = i.invoice_id AND ${UNWITHDRAWN}
      WHERE i.status <> 'voided' AND ${where}
        AND ${EARLIEST_IN_FORCE}
        AND NOT EXISTS (SELECT 1 FROM party_volume_entry e
                         WHERE e.allocation_id = i.allocation_id AND e.trading_party_id = i.liable_party_id AND ${LIVE_CREDIT})
      ORDER BY i.invoice_id`,
    params,
    db,
  );
}

async function appendCredit(db: PoolClient, row: Qualifying, entryType: "credit" | "import", clock: Clock, extraSource: Record<string, unknown> = {}): Promise<string | null> {
  const closed = row.closed_allocated_at.toISOString();
  const settled = row.confirmed_at.toISOString();
  const entryId = randomUUID();
  const inserted = await query<{ entry_id: string; recorded_at: Date }>(
    `INSERT INTO party_volume_entry
       (entry_id, trading_party_id, side, entry_type, allocation_id, invoice_id, opportunity_id, payment_confirmation_id,
        amount_irr, transaction_amount, transaction_currency, closed_allocated_at, settled_at, qualified_at, recorded_at, source)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::numeric, $9::numeric, 'IRR', $10, $11, GREATEST($10::timestamptz, $11::timestamptz),
             ${RECORDED_AT("$12", "$2")}, $13::jsonb)
     ON CONFLICT DO NOTHING
     RETURNING entry_id, recorded_at`,
    [
      entryId, row.liable_party_id, row.liable_side, entryType, row.allocation_id, row.invoice_id, row.opportunity_id,
      row.payment_confirmation_id, row.amount, closed, settled, clock.iso,
      JSON.stringify({ settlementEventId: row.source_event_id, paymentConfirmationId: row.payment_confirmation_id, closedAllocatedAt: closed, confirmedAt: settled, ...extraSource }),
    ],
    db,
  );
  if (inserted.length === 0) return null;
  await enqueueEvent(db, {
    eventType: "fee.volume_credited",
    aggregateId: row.invoice_id,
    actorId: "system",
    payload: {
      entry_id: entryId, trading_party_id: row.liable_party_id, liable_side: row.liable_side, allocation_id: row.allocation_id,
      invoice_id: row.invoice_id, opportunity_id: row.opportunity_id, amount_irr: row.amount, entry_type: entryType,
      qualified_at: closed > settled ? closed : settled, recorded_at: inserted[0].recorded_at.toISOString(),
    },
  });
  return entryId;
}

/** Credits every invoice that now qualifies under `where`. Safe to repeat: an existing credit is never written twice. */
async function creditQualifying(db: PoolClient, where: string, params: unknown[], clock: Clock): Promise<string[]> {
  const rows = await qualifyingInvoices(db, where, params);
  if (rows.length === 0) return [];
  await lockParties(db, rows.map((r) => r.liable_party_id));
  const written: string[] = [];
  // Read again under the locks: another transaction may have credited meanwhile.
  for (const row of await qualifyingInvoices(db, where, params)) {
    const id = await appendCredit(db, row, "credit", clock);
    if (id) written.push(id);
  }
  return written;
}

/**
 * Records that a competition reached `Closed, allocated`, in the transaction that decides
 * it, and credits the invoices that were settled before.
 */
export async function recordClosedAllocated(db: PoolClient, opportunityId: string, clock: Clock): Promise<void> {
  await query(
    "UPDATE competition_opportunity SET closed_allocated_at = $2 WHERE opportunity_id = $1 AND closed_allocated_at IS NULL",
    [opportunityId, clock.iso],
    db,
  );
  await creditQualifying(db, "i.opportunity_id = $1", [opportunityId], clock);
}

export type SettlementCause = {
  cause: "payment_confirmed" | "confirmation_withdrawn";
  paymentConfirmationId: string;
  correctionId: string | null;
  eventId: string | null;
};
export type SettlementState = { status: string; settledAt: string | null };

/**
 * Sets the invoice's settlement status from the confirmations that still stand (Decision D-177).
 *
 * - At least one confirmation that is not withdrawn: `settled`, dated by the earliest of them.
 * - None, and the invoice was `settled`: back to the unpaid status of the approved lifecycle,
 *   `debt_posted` when debt was posted for it and `issued` otherwise. It is derived from the
 *   invoice's own facts, not copied from what the status was before.
 * - None, and the invoice was not `settled`: unchanged. No code here writes `partially_paid`;
 *   a label already on the invoice is left as it is, and a partial payment settles nothing.
 * - A voided invoice is never changed.
 *
 * Amount, currency, rate, basis and tier determination are never touched. Every change is
 * appended to `invoice_status_transition` and announced as `fee.invoice_settlement_changed`.
 * The caller holds the competition lock.
 */
export async function recomputeInvoiceSettlement(db: PoolClient, invoiceId: string, clock: Clock, why: SettlementCause): Promise<{ changed: boolean; previous: SettlementState; resulting: SettlementState }> {
  const invoice = (await query<{ status: string; settled_at: Date | null; debt_posted_at: Date | null; liable_party_id: string; allocation_id: string; liable_side: Side; synthetic_test: boolean }>(
    "SELECT status, settled_at, debt_posted_at, liable_party_id, allocation_id, liable_side, synthetic_test FROM invoice WHERE invoice_id = $1 FOR UPDATE", [invoiceId], db,
  ))[0];
  if (!invoice) throw new Error("Invoice is not known yet");
  const previous: SettlementState = { status: invoice.status, settledAt: invoice.settled_at?.toISOString() ?? null };
  if (invoice.status === "voided") return { changed: false, previous, resulting: previous };
  const valid = await query<{ payment_confirmation_id: string; confirmed_at: Date }>(
    `SELECT s.payment_confirmation_id, s.confirmed_at FROM invoice_settlement s
      WHERE s.invoice_id = $1 AND ${UNWITHDRAWN} ORDER BY s.confirmed_at, s.payment_confirmation_id`,
    [invoiceId],
    db,
  );
  const resulting: SettlementState = valid.length > 0
    ? { status: "settled", settledAt: valid[0].confirmed_at.toISOString() }
    : { status: invoice.status === "settled" ? (invoice.debt_posted_at ? "debt_posted" : "issued") : invoice.status, settledAt: null };
  if (resulting.status === previous.status && resulting.settledAt === previous.settledAt) return { changed: false, previous, resulting };

  await query("UPDATE invoice SET status = $2, settled_at = $3, updated_at = $4 WHERE invoice_id = $1", [invoiceId, resulting.status, resulting.settledAt, clock.iso], db);
  const transitionId = randomUUID();
  await query(
    `INSERT INTO invoice_status_transition
       (transition_id, invoice_id, previous_status, resulting_status, previous_settled_at, resulting_settled_at, cause,
        payment_confirmation_id, correction_id, valid_confirmation_ids, source_event_id, recorded_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12)`,
    [
      transitionId, invoiceId, previous.status, resulting.status, previous.settledAt, resulting.settledAt, why.cause, why.paymentConfirmationId,
      why.correctionId, JSON.stringify(valid.map((v) => v.payment_confirmation_id)), why.eventId, clock.iso,
    ],
    db,
  );
  await enqueueEvent(db, {
    eventType: "fee.invoice_settlement_changed",
    aggregateId: invoiceId,
    actorId: "system",
    payload: {
      transition_id: transitionId, invoice_id: invoiceId, allocation_id: invoice.allocation_id, trading_party_id: invoice.liable_party_id,
      previous_status: previous.status, resulting_status: resulting.status, previous_settled_at: previous.settledAt,
      resulting_settled_at: resulting.settledAt, cause: why.cause, payment_confirmation_id: why.paymentConfirmationId,
      correction_id: why.correctionId,
      // Decisions D-017 and D-032: the fee is outstanding until the invoice is fully settled.
      fee_outstanding: resulting.status !== "settled",
      // The invoice's own mark, which never changes (D-362 item 4). Always stated.
      synthetic_test: invoice.synthetic_test === true,
    },
  });
  // Decision D-289: the debt of this invoice, when one was recorded, closes and opens with it.
  if ((resulting.status === "settled") !== (previous.status === "settled")) {
    await followInvoiceSettlement(db, invoice.allocation_id, invoice.liable_side, resulting.status === "settled", why.cause, clock, why.eventId);
  }
  return { changed: true, previous, resulting };
}

export type PaymentConfirmationInput = {
  invoiceId: string;
  paymentConfirmationId: string;
  /** Confirmation time recorded by the owner of the fact. Decides qualification (D-167). */
  confirmedAt: string;
  fullySettled: boolean;
  eventId: string | null;
  /** Optional statements of the event. When present they must agree with the invoice. */
  paidAt?: string | null;
  allocationId?: string | null;
  tradingPartyId?: string | null;
  amountIrr?: string | null;
  currency?: string | null;
};
export type PaymentOutcome =
  | "credited" | "recorded" | "ignored_partial" | "duplicate" | "conflict"
  /** A confirmation of an invoice that already has one in force: kept and reported, counted only once the other is withdrawn. */
  | "kept_second_confirmation"
  /** The confirmation was withdrawn before it arrived here. It is kept as evidence and never counts (D-177, I8). */
  | "withdrawn_before_arrival";

/**
 * Determination TD-025 under D-174: a confirmation whose time is later than this service's clock is
 * neither stored nor dropped. The handler fails with this error, so the event is handed back and
 * evaluated again under the consumer's delivery limit, and is dead-lettered if it is still ahead.
 * No tolerance is applied: one millisecond ahead is ahead.
 */
export class ConfirmationAheadOfClockError extends Error {
  readonly confirmationAheadOfClock = true;
  constructor(readonly paymentConfirmationId: string, readonly confirmedAt: string, readonly observedAt: string) {
    super(`Payment confirmation time ${confirmedAt} is ahead of the ledger clock ${observedAt}`);
    this.name = "ConfirmationAheadOfClockError";
  }
}

/** A refused or deferred event leaves evidence and nothing else: no settlement, no status change, no volume. */
async function refuse<O extends string>(
  db: PoolClient, input: { invoiceId: string; paymentConfirmationId: string; eventId: string | null }, eventType: string, reason: string, outcome: O,
  detail: Record<string, unknown> = {},
): Promise<{ outcome: O }> {
  // A refusal is reported once. The same event delivered again finds its report in the outbox, whose rows
  // are never removed, and adds nothing: payment events are applied without the Redis marker.
  const reported = await query(
    `SELECT 1 FROM outbox_message
      WHERE aggregate_id = $1 AND event_type = $2 AND payload->>'payment_confirmation_id' = $3 AND payload->>'reason' = $4
        AND payload->>'source_event_id' IS NOT DISTINCT FROM $5
      LIMIT 1`,
    [input.invoiceId, eventType, input.paymentConfirmationId, reason, input.eventId],
    db,
  );
  if (reported.length > 0) return { outcome };
  await enqueueEvent(db, {
    eventType,
    aggregateId: input.invoiceId,
    actorId: "system",
    payload: { invoice_id: input.invoiceId, payment_confirmation_id: input.paymentConfirmationId, source_event_id: input.eventId, reason, ...detail },
  });
  return { outcome };
}

/**
 * Consumer of `payment.confirmed`, version 1, of contract-service (D-110, D-176). A credit needs all of:
 * `invoice_id`, `payment_confirmation_id`, `confirmed_at` and `fully_settled: true`.
 * A partial or unconfirmed payment credits nothing. Statements about the allocation, the
 * party, the amount and the currency are checked against this service's own invoice and
 * refuse the event when they disagree; they never overwrite it.
 */
export async function recordPaymentConfirmation(input: PaymentConfirmationInput, clockFn: ClockFn = dbClock): Promise<{ outcome: PaymentOutcome }> {
  if (!input.fullySettled) return { outcome: "ignored_partial" };
  const confirmedMs = Date.parse(input.confirmedAt);
  if (!Number.isFinite(confirmedMs)) throw new Error("Event payload field confirmed_at is not a time");
  const paidMs = input.paidAt === null || input.paidAt === undefined ? null : Date.parse(input.paidAt);
  if (paidMs !== null && !Number.isFinite(paidMs)) throw new Error("Event payload field paid_at is not a time");
  if (!input.paymentConfirmationId || input.paymentConfirmationId.length > 200) throw new Error("Event payload field payment_confirmation_id is missing");
  const statedAmount = input.amountIrr === null || input.amountIrr === undefined ? null : parseDecimal(input.amountIrr);
  if (input.amountIrr !== null && input.amountIrr !== undefined && !statedAmount) throw new Error("Event payload field amount is not a decimal string");
  const result = await withTransaction(async (db): Promise<{ outcome: PaymentOutcome } | { ahead: ConfirmationAheadOfClockError }> => {
    // An unknown invoice is retried: the confirmation may have overtaken the allocation.
    const known = (await query<{ opportunity_id: string }>("SELECT opportunity_id FROM invoice WHERE invoice_id = $1", [input.invoiceId], db))[0];
    if (!known) throw new Error("Invoice is not known yet");
    // The same lock as the transaction that decides `Closed, allocated`: whichever commits second sees the other.
    await lockCompetition(db, known.opportunity_id);
    const clock = await clockFn(db);
    const invoice = (await query<{ invoice_id: string; status: string; allocation_id: string; liable_party_id: string; fee_amount_irr: string; currency: string; synthetic_test: boolean }>(
      "SELECT invoice_id, status, allocation_id, liable_party_id, fee_amount_irr::text, currency, synthetic_test FROM invoice WHERE invoice_id = $1 FOR UPDATE", [input.invoiceId], db,
    ))[0];
    if (!invoice) throw new Error("Invoice is not known yet");
    // A refused confirmation is always reported: acknowledged without a report, nobody would learn of it.
    if (invoice.status === "voided") return refuse(db, input, "fee.settlement_conflict", "invoice_voided", "conflict");

    const same = (await query<{ invoice_id: string }>(
      "SELECT invoice_id FROM invoice_settlement WHERE payment_confirmation_id = $1", [input.paymentConfirmationId], db,
    ))[0];
    if (same) {
      if (same.invoice_id !== input.invoiceId) return refuse(db, input, "fee.settlement_conflict", "confirmation_recorded_for_another_invoice", "conflict");
      // A repeated delivery. The credit may still be missing if the competition closed since.
      const late = await creditQualifying(db, "i.invoice_id = $1", [input.invoiceId], clock);
      return { outcome: late.length ? "credited" : "duplicate" };
    }

    // Where only test accounts may act (D-362), a payment settles a test invoice only. No invoice without the
    // mark is issued there, so one can come only from another environment's records (a restored database) or
    // from before the rule; a confirmation of it, whenever it was recorded, settles and credits nothing here.
    // It is reported like every refused confirmation. A confirmation applied before stays what it is (above).
    if (syntheticOnly() && invoice.synthetic_test !== true) return refuse(db, input, "fee.settlement_conflict", "invoice_not_a_test", "conflict");

    // Times first. A payment later than its own confirmation contradicts itself whatever the clock says:
    // it is refused for good (TD-025), before the clock is consulted.
    if (paidMs !== null && paidMs > confirmedMs) return refuse(db, input, "fee.settlement_conflict", "payment_after_confirmation", "conflict");
    // A record dated after now is never stored, so it cannot count today or later by accident. It is not
    // dropped either: the wait is reported once, in this transaction, which writes nothing else, and the
    // event is handed back after the commit. With `paid_at <= confirmed_at` one comparison covers both times.
    if (confirmedMs > Number(clock.ms)) {
      const confirmedAt = new Date(confirmedMs).toISOString();
      await refuse(db, input, "fee.settlement_deferred", "confirmation_time_ahead_of_clock", "deferred", {
        confirmed_at: confirmedAt, paid_at: paidMs === null ? null : new Date(paidMs).toISOString(), observed_at: clock.iso,
      });
      return { ahead: new ConfirmationAheadOfClockError(input.paymentConfirmationId, confirmedAt, clock.iso) };
    }
    // The event may not disagree with the invoice it names.
    if (input.allocationId && input.allocationId !== invoice.allocation_id) return refuse(db, input, "fee.settlement_conflict", "allocation_mismatch", "conflict");
    if (input.tradingPartyId && input.tradingPartyId !== invoice.liable_party_id) return refuse(db, input, "fee.settlement_conflict", "trading_party_mismatch", "conflict");
    if (input.currency && input.currency !== invoice.currency) return refuse(db, input, "fee.settlement_conflict", "currency_mismatch", "conflict");
    if (statedAmount && !statedAmount.eq(mustNumeric(invoice.fee_amount_irr))) return refuse(db, input, "fee.settlement_conflict", "amount_mismatch", "conflict");
    // A confirmation whose withdrawal arrived first (D-177, I8): it is kept, because it did happen,
    // and it settles nothing and credits nothing, now or when the competition closes.
    const withdrawn = (await query<{ correction_id: string }>("SELECT correction_id FROM volume_correction WHERE payment_confirmation_id = $1", [input.paymentConfirmationId], db))[0];
    if (withdrawn) {
      await query(
        `INSERT INTO invoice_settlement (payment_confirmation_id, invoice_id, confirmed_at, paid_at, source_event_id, source, recorded_at)
         VALUES ($1, $2, $3, $4, $5, 'event', $6)`,
        [input.paymentConfirmationId, input.invoiceId, new Date(confirmedMs).toISOString(), paidMs === null ? null : new Date(paidMs).toISOString(), input.eventId, clock.iso],
        db,
      );
      return refuse(db, input, "fee.settlement_rejected", "confirmation_already_withdrawn", "withdrawn_before_arrival", { correction_id: withdrawn.correction_id });
    }
    // Decision D-110: at most one confirmation in force per invoice. A second one is reported. It is
    // also kept: it may be a valid reconfirmation that overtook the withdrawal of the first one. Kept,
    // it changes no status and credits nothing now; when that withdrawal is applied, the status is
    // computed from the confirmations that remain and this one counts. If no withdrawal ever comes,
    // the reconciliation lists the invoice among those with several confirmations in force.
    const other = await query(`SELECT 1 FROM invoice_settlement s WHERE s.invoice_id = $1 AND ${UNWITHDRAWN}`, [input.invoiceId], db);
    if (other.length > 0) {
      await query(
        `INSERT INTO invoice_settlement (payment_confirmation_id, invoice_id, confirmed_at, paid_at, source_event_id, source, recorded_at)
         VALUES ($1, $2, $3, $4, $5, 'event', $6)`,
        [input.paymentConfirmationId, input.invoiceId, new Date(confirmedMs).toISOString(), paidMs === null ? null : new Date(paidMs).toISOString(), input.eventId, clock.iso],
        db,
      );
      return refuse(db, input, "fee.settlement_conflict", "second_confirmation_for_invoice", "kept_second_confirmation", { kept: true });
    }

    await query(
      `INSERT INTO invoice_settlement (payment_confirmation_id, invoice_id, confirmed_at, paid_at, source_event_id, source, recorded_at)
       VALUES ($1, $2, $3, $4, $5, 'event', $6)`,
      [input.paymentConfirmationId, input.invoiceId, new Date(confirmedMs).toISOString(), paidMs === null ? null : new Date(paidMs).toISOString(), input.eventId, clock.iso],
      db,
    );
    await recomputeInvoiceSettlement(db, input.invoiceId, clock, { cause: "payment_confirmed", paymentConfirmationId: input.paymentConfirmationId, correctionId: null, eventId: input.eventId });
    const credited = await creditQualifying(db, "i.invoice_id = $1", [input.invoiceId], clock);
    return { outcome: credited.length ? "credited" : "recorded" };
  });
  if ("ahead" in result) throw result.ahead;
  return result;
}

export const onPaymentConfirmed: EventHandler = async (envelope) => {
  const p = envelope.payload;
  if (typeof p.invoice_id !== "string") throw new Error("Event payload field invoice_id is missing");
  if (p.fully_settled !== true) return;
  if (typeof p.payment_confirmation_id !== "string" || typeof p.confirmed_at !== "string") {
    throw new Error("Event payload fields payment_confirmation_id and confirmed_at are required");
  }
  const text = (value: unknown) => (typeof value === "string" && value ? value : null);
  await recordPaymentConfirmation({
    invoiceId: requireUuid(p.invoice_id, "invoice_id"), paymentConfirmationId: p.payment_confirmation_id,
    confirmedAt: p.confirmed_at, fullySettled: true, eventId: envelope.event_id,
    paidAt: text(p.paid_at), allocationId: text(p.allocation_id), tradingPartyId: text(p.trading_party_id),
    amountIrr: text(p.amount), currency: text(p.currency),
  });
};

// ---------------------------------------------------------------------------------------
// Tier determination
// ---------------------------------------------------------------------------------------

export type TieredConditions = { windowDays: number; schedule: Tier[]; configVersionId: string };
export type Determination = { determinationId: string; percent: Frac; tierIndex: number; volumeIrr: string };
export type TieredResult = { ok: true; byParty: Map<string, Determination> } | { ok: false; hold: string };

/** Whether the historical import was approved and completed (Decision D-169). Without it the ledger is not a history. */
export async function historyComplete(db: Db): Promise<boolean> {
  return (await query("SELECT 1 FROM volume_ledger_milestone WHERE milestone = 'history_complete'", [], db)).length > 0;
}

/**
 * Whether the identity owner's party id is confirmed as the stable trading-party identity.
 * This service has no way to establish that and no code here records it.
 */
export async function tradingPartyIdentityConfirmed(db: Db): Promise<boolean> {
  return (await query("SELECT 1 FROM volume_ledger_milestone WHERE milestone = 'trading_party_identity_confirmed'", [], db)).length > 0;
}

/** A settled, finalized, closed invoice of the party that has no live credit: the ledger does not hold all of its volume. */
async function hasMissingCredit(db: Db, partyId: string): Promise<boolean> {
  const rows = await query(
    `SELECT 1
       FROM invoice i
       JOIN allocation a ON a.allocation_id = i.allocation_id AND a.status = 'finalized'
       JOIN competition_opportunity co ON co.opportunity_id = i.opportunity_id AND co.outcome = 'closed_allocated'
        AND co.transaction_currency = 'IRR'
       JOIN invoice_settlement s ON s.invoice_id = i.invoice_id AND ${UNWITHDRAWN}
      WHERE i.liable_party_id = $1 AND i.status <> 'voided'
        AND NOT EXISTS (SELECT 1 FROM party_volume_entry e
                         WHERE e.allocation_id = i.allocation_id AND e.trading_party_id = i.liable_party_id AND ${LIVE_CREDIT})
      LIMIT 1`,
    [partyId],
    db,
  );
  return rows.length > 0;
}

async function determine(db: PoolClient, partyId: string, conditions: TieredConditions, clock: Clock): Promise<Determination | { hold: string }> {
  const schedule = parseSchedule(conditions.schedule);
  if (!schedule) return { hold: "tariff_configuration_unavailable" };
  const window = volumeWindow(Number(clock.ms), conditions.windowDays);
  const read = async () =>
    (await query<{ determination_id: string; fee_rate_percent: string; tier_index: number; volume_irr: string }>(
      `SELECT determination_id, fee_rate_percent::text, tier_index, volume_irr::text FROM party_tier_determination
        WHERE trading_party_id = $1 AND tehran_date = $2::date AND config_version_id = $3`,
      [partyId, window.date, conditions.configVersionId],
      db,
    ))[0];
  const stored = await read();
  const asDetermination = (r: NonNullable<typeof stored>): Determination => ({
    determinationId: r.determination_id, percent: mustNumeric(r.fee_rate_percent), tierIndex: r.tier_index, volumeIrr: r.volume_irr,
  });
  // The day's determination exists: every allocation of the day uses it, whatever was recorded since.
  if (stored) return asDetermination(stored);

  if (await hasMissingCredit(db, partyId)) return { hold: "tiered_ledger_incomplete" };
  const start = new Date(window.startMs).toISOString();
  const end = new Date(window.endMs).toISOString();
  // A reversal counts only together with the credit it withdraws, and only once it was recorded before the day began.
  const rows = await query<{ entry_id: string; amount_irr: string; reversal_id: string | null }>(
    `SELECT e.entry_id, e.amount_irr::text, r.entry_id AS reversal_id
       FROM party_volume_entry e
       LEFT JOIN party_volume_entry r ON r.reverses_entry_id = e.entry_id AND r.recorded_at < $3
      WHERE e.trading_party_id = $1 AND e.entry_type <> 'reversal'
        AND e.qualified_at >= $2 AND e.qualified_at < $3 AND e.recorded_at < $3
      ORDER BY e.entry_seq`,
    [partyId, start, end],
    db,
  );
  let volume = Frac.ZERO;
  const counted: string[] = [];
  for (const row of rows) {
    counted.push(row.entry_id);
    if (row.reversal_id) counted.push(row.reversal_id);
    else volume = volume.add(mustNumeric(row.amount_irr));
  }
  const tier = selectTier(volume, schedule);
  // Cannot happen with the rules above; a total below zero is never turned into a rate.
  if (!tier) return { hold: "tiered_ledger_inconsistent" };

  await query(
    `INSERT INTO party_tier_determination
       (determination_id, trading_party_id, tehran_date, config_version_id, window_days, window_start, window_end, volume_irr,
        tier_index, fee_rate_percent, schedule, counted_entry_ids, counted_entries_sha256, determined_at)
     VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8::numeric, $9, $10::numeric, $11::jsonb, $12::jsonb, $13, $14)
     ON CONFLICT (trading_party_id, tehran_date, config_version_id) DO NOTHING`,
    [
      randomUUID(), partyId, window.date, conditions.configVersionId, conditions.windowDays, start, end, volume.toDecimal(),
      tier.index, tier.percent.toDecimal(), JSON.stringify(conditions.schedule), JSON.stringify(counted),
      createHash("sha256").update(counted.join(",")).digest("hex"), clock.iso,
    ],
    db,
  );
  const written = await read();
  return written ? asDetermination(written) : { hold: "tiered_ledger_inconsistent" };
}

/**
 * The tier of each liable party for allocations created now, or the reason they are held.
 * Nothing is assumed: an unapproved history, a missing credit or an unusable schedule holds
 * the allocation, and the Fixed model is never used instead.
 */
export async function determineTiers(db: PoolClient, partyIds: string[], conditions: TieredConditions, clock: Clock): Promise<TieredResult> {
  if (!(await historyComplete(db))) return { ok: false, hold: "tiered_ledger_history_incomplete" };
  // One company may still hold several party ids; a total per id would not be the party's volume (D-167).
  if (!(await tradingPartyIdentityConfirmed(db))) return { ok: false, hold: "tiered_trading_party_identity_unconfirmed" };
  await lockParties(db, partyIds);
  const byParty = new Map<string, Determination>();
  for (const partyId of [...new Set(partyIds)].sort()) {
    const result = await determine(db, partyId, conditions, clock);
    if ("hold" in result) return { ok: false, hold: result.hold };
    byParty.set(partyId, result);
  }
  return { ok: true, byParty };
}

// ---------------------------------------------------------------------------------------
// Withdrawal of a payment confirmation (Decisions D-168, D-175, D-177)
// ---------------------------------------------------------------------------------------

export type ConfirmationWithdrawalInput = {
  /** Identifier of the withdrawal in contract-service. One withdrawal is applied once. */
  withdrawalId: string;
  paymentConfirmationId: string;
  invoiceId: string;
  /** The producer's clock at the withdrawal. Evidence only: this service orders by its own clock. */
  withdrawnAt: string;
  /** The operator named by the event envelope. */
  actorId: string;
  eventId: string | null;
  correlationId?: string | null;
  causationId?: string | null;
  /** Optional statements of the event. When present they must agree with the invoice. */
  allocationId?: string | null;
  tradingPartyId?: string | null;
  amountIrr?: string | null;
  currency?: string | null;
};
export type WithdrawalOutcome =
  /** The confirmation's credit was reversed. */
  | "reversed"
  /** The confirmation was known and had produced no credit. */
  | "withdrawn"
  /** The confirmation is not known here yet; the withdrawal is kept so that it can never count. */
  | "recorded_before_confirmation"
  | "duplicate" | "conflict";

/**
 * Applies one `payment.confirmation_withdrawn` of contract-service. There is no correction
 * command in this service: the only authoritative withdrawal is the one recorded where the
 * confirmation lives (D-175), and this is its consequence here.
 *
 * - The confirmation stops counting. Its credit, if any, is reversed by an appended row that
 *   counts from the next Tehran day, like every ledger row. Nothing is edited and no past
 *   determination or invoice is recalculated.
 * - The invoice's settlement status is recomputed from the confirmations that still stand.
 * - It is not a refund and it changes no contract, allocation or commitment.
 * - A withdrawal that arrives before its confirmation is recorded all the same; the
 *   confirmation is then kept as evidence when it arrives and never settles or credits.
 */
export async function recordConfirmationWithdrawal(input: ConfirmationWithdrawalInput, clockFn: ClockFn = dbClock): Promise<{ outcome: WithdrawalOutcome; correctionId: string | null; reversalEntryId: string | null }> {
  const withdrawalId = typeof input.withdrawalId === "string" ? input.withdrawalId.trim() : "";
  const confirmationId = typeof input.paymentConfirmationId === "string" ? input.paymentConfirmationId.trim() : "";
  if (!withdrawalId || withdrawalId.length > 200) throw new Error("Event payload field withdrawal_id is missing");
  if (!confirmationId || confirmationId.length > 200) throw new Error("Event payload field payment_confirmation_id is missing");
  const withdrawnMs = Date.parse(input.withdrawnAt);
  if (!Number.isFinite(withdrawnMs)) throw new Error("Event payload field withdrawn_at is not a time");
  const actorId = typeof input.actorId === "string" && input.actorId.trim() ? input.actorId.trim().slice(0, 200) : "";
  if (!actorId) throw new Error("Event actor_id is missing");
  const statedAmount = input.amountIrr === null || input.amountIrr === undefined ? null : parseDecimal(input.amountIrr);
  if (input.amountIrr !== null && input.amountIrr !== undefined && !statedAmount) throw new Error("Event payload field amount is not a decimal string");
  const invoiceId = requireUuid(input.invoiceId, "invoice_id");
  const named = { invoiceId, paymentConfirmationId: confirmationId, eventId: input.eventId };
  const none = { correctionId: null, reversalEntryId: null };

  return withTransaction(async (db) => {
    // An unknown invoice is retried: the withdrawal may have overtaken the allocation.
    const known = (await query<{ opportunity_id: string }>("SELECT opportunity_id FROM invoice WHERE invoice_id = $1", [invoiceId], db))[0];
    if (!known) throw new Error("Invoice is not known yet");
    // The same lock as confirmations and the closing transaction: one of them at a time per competition.
    await lockCompetition(db, known.opportunity_id);
    const clock = await clockFn(db);
    const invoice = (await query<{ status: string; settled_at: Date | null; allocation_id: string; liable_party_id: string; fee_amount_irr: string; currency: string }>(
      "SELECT status, settled_at, allocation_id, liable_party_id, fee_amount_irr::text, currency FROM invoice WHERE invoice_id = $1 FOR UPDATE", [invoiceId], db,
    ))[0];
    if (!invoice) throw new Error("Invoice is not known yet");

    const applied = (await query<{ correction_id: string; payment_confirmation_id: string; invoice_id: string }>(
      "SELECT correction_id, payment_confirmation_id, invoice_id FROM volume_correction WHERE withdrawal_id = $1", [withdrawalId], db,
    ))[0];
    if (applied) {
      // A redelivery. The same withdrawal naming something else is a fault upstream.
      if (applied.payment_confirmation_id !== confirmationId || applied.invoice_id !== invoiceId) {
        return { ...(await refuse(db, named, "fee.settlement_conflict", "withdrawal_id_reused", "conflict" as const, { withdrawal_id: withdrawalId })), ...none };
      }
      const reversal = (await query<{ entry_id: string }>("SELECT entry_id FROM party_volume_entry WHERE correction_id = $1", [applied.correction_id], db))[0];
      return { outcome: "duplicate" as const, correctionId: applied.correction_id, reversalEntryId: reversal?.entry_id ?? null };
    }
    if ((await query("SELECT 1 FROM volume_correction WHERE payment_confirmation_id = $1", [confirmationId], db)).length > 0) {
      return { ...(await refuse(db, named, "fee.settlement_conflict", "second_withdrawal_for_confirmation", "conflict" as const, { withdrawal_id: withdrawalId })), ...none };
    }
    // The event may not disagree with the invoice it names.
    const mismatch =
      input.allocationId && input.allocationId !== invoice.allocation_id ? "allocation_mismatch"
      : input.tradingPartyId && input.tradingPartyId !== invoice.liable_party_id ? "trading_party_mismatch"
      : input.currency && input.currency !== invoice.currency ? "currency_mismatch"
      : statedAmount && !statedAmount.eq(mustNumeric(invoice.fee_amount_irr)) ? "amount_mismatch"
      : null;
    if (mismatch) return { ...(await refuse(db, named, "fee.settlement_conflict", mismatch, "conflict" as const, { withdrawal_id: withdrawalId })), ...none };
    const settlement = (await query<{ invoice_id: string; confirmed_at: Date }>(
      "SELECT invoice_id, confirmed_at FROM invoice_settlement WHERE payment_confirmation_id = $1", [confirmationId], db,
    ))[0];
    if (settlement && settlement.invoice_id !== invoiceId) {
      return { ...(await refuse(db, named, "fee.settlement_conflict", "confirmation_of_another_invoice", "conflict" as const, { withdrawal_id: withdrawalId })), ...none };
    }

    await lockParties(db, [invoice.liable_party_id]);
    const credit = (await query<{
      entry_id: string; trading_party_id: string; side: Side; allocation_id: string; opportunity_id: string; amount_irr: string;
      closed_allocated_at: Date; settled_at: Date; qualified_at: Date;
    }>(
      `SELECT entry_id, trading_party_id, side, allocation_id, opportunity_id, amount_irr::text, closed_allocated_at, settled_at, qualified_at
         FROM party_volume_entry WHERE payment_confirmation_id = $1 AND entry_type <> 'reversal'`,
      [confirmationId],
      db,
    ))[0];

    const correctionId = randomUUID();
    const reversalEntryId = credit ? randomUUID() : null;
    const before = {
      confirmationKnown: Boolean(settlement), confirmedAt: settlement?.confirmed_at.toISOString() ?? null,
      invoiceStatus: invoice.status, invoiceSettledAt: invoice.settled_at?.toISOString() ?? null,
      ledgerEntryId: credit?.entry_id ?? null, creditedAmountIrr: credit?.amount_irr ?? null, tradingPartyId: invoice.liable_party_id,
    };
    await query(
      `INSERT INTO volume_correction
         (correction_id, withdrawal_id, payment_confirmation_id, invoice_id, actor_id, withdrawn_at, confirmation_known, before_state,
          source_event_id, correlation_id, causation_id, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12)`,
      [
        correctionId, withdrawalId, confirmationId, invoiceId, actorId, new Date(withdrawnMs).toISOString(), Boolean(settlement),
        JSON.stringify(before), input.eventId, input.correlationId ?? null, input.causationId ?? null, clock.iso,
      ],
      db,
    );
    if (credit && reversalEntryId) {
      await query(
        `INSERT INTO party_volume_entry
           (entry_id, trading_party_id, side, entry_type, allocation_id, invoice_id, opportunity_id, payment_confirmation_id,
            reverses_entry_id, correction_id, amount_irr, transaction_amount, transaction_currency, closed_allocated_at,
            settled_at, qualified_at, recorded_at, source)
         VALUES ($1, $2, $3, 'reversal', $4, $5, $6, $7, $8, $9, -($10::numeric), -($10::numeric), 'IRR', $11, $12, $13,
                 ${RECORDED_AT("$14", "$2")}, $15::jsonb)`,
        [
          reversalEntryId, credit.trading_party_id, credit.side, credit.allocation_id, invoiceId, credit.opportunity_id, confirmationId,
          credit.entry_id, correctionId, credit.amount_irr, credit.closed_allocated_at.toISOString(), credit.settled_at.toISOString(),
          credit.qualified_at.toISOString(), clock.iso, JSON.stringify({ correctionId, withdrawalId, reversesEntryId: credit.entry_id }),
        ],
        db,
      );
    }
    const settlementChange = await recomputeInvoiceSettlement(db, invoiceId, clock, { cause: "confirmation_withdrawn", paymentConfirmationId: confirmationId, correctionId, eventId: input.eventId });
    // A reconfirmation that arrived before this withdrawal is in force now: it earns the credit the reversal took away.
    await creditQualifying(db, "i.invoice_id = $1", [invoiceId], clock);
    await enqueueEvent(db, {
      eventType: "fee.payment_confirmation_withdrawn",
      aggregateId: invoiceId,
      actorId,
      correlationId: input.correlationId ?? null,
      payload: {
        correction_id: correctionId, withdrawal_id: withdrawalId, invoice_id: invoiceId, payment_confirmation_id: confirmationId,
        confirmation_known: Boolean(settlement), reversal_entry_id: reversalEntryId, reversed_entry_id: credit?.entry_id ?? null,
        trading_party_id: invoice.liable_party_id, previous_invoice_status: settlementChange.previous.status,
        resulting_invoice_status: settlementChange.resulting.status, source_event_id: input.eventId,
      },
    });
    return { outcome: credit ? "reversed" as const : settlement ? "withdrawn" as const : "recorded_before_confirmation" as const, correctionId, reversalEntryId };
  });
}

export const onPaymentConfirmationWithdrawn: EventHandler = async (envelope) => {
  const p = envelope.payload;
  for (const field of ["withdrawal_id", "payment_confirmation_id", "invoice_id", "withdrawn_at"]) {
    if (typeof p[field] !== "string" || !p[field]) throw new Error(`Event payload field ${field} is missing`);
  }
  const text = (value: unknown) => (typeof value === "string" && value ? value : null);
  await recordConfirmationWithdrawal({
    withdrawalId: p.withdrawal_id as string, paymentConfirmationId: p.payment_confirmation_id as string,
    invoiceId: requireUuid(p.invoice_id, "invoice_id"), withdrawnAt: p.withdrawn_at as string,
    actorId: text(envelope.actor_id) ?? "", eventId: envelope.event_id, correlationId: text(envelope.correlation_id),
    causationId: text(p.causation_id), allocationId: text(p.allocation_id), tradingPartyId: text(p.trading_party_id),
    amountIrr: text(p.amount), currency: text(p.currency),
  });
};

// ---------------------------------------------------------------------------------------
// Reconciliation and historical import (Decision D-169)
// ---------------------------------------------------------------------------------------

export type Reconciliation = {
  timeZone: string;
  historyComplete: boolean;
  tradingPartyIdentityConfirmed: boolean;
  /** Settled, finalized, closed invoices without a live credit. */
  missingCredits: Array<{ invoiceId: string; allocationId: string; opportunityId: string; tradingPartyId: string; reason: string }>;
  /** Rows recorded on a later Tehran day than the day they qualified: they counted late. */
  lateEntries: Array<{ entryId: string; tradingPartyId: string; qualifiedAt: string; recordedAt: string }>;
  /** Invoices marked settled with no confirmation in force: their settlement cannot be verified. */
  settledWithoutConfirmation: string[];
  /** Invoices with a confirmation in force that are not marked settled. */
  unsettledWithConfirmation: string[];
  /** Credits that still count although their confirmation was withdrawn. */
  creditsOfWithdrawnConfirmations: Array<{ entryId: string; paymentConfirmationId: string; tradingPartyId: string }>;
  /** Withdrawals whose confirmation has never arrived here. */
  withdrawalsWithoutConfirmation: Array<{ correctionId: string; withdrawalId: string; paymentConfirmationId: string; invoiceId: string }>;
  /** Invoices with more than one confirmation in force. */
  invoicesWithSeveralConfirmations: string[];
  entryCount: number;
};

/** Read-only comparison of the ledger with its sources. It writes and corrects nothing. */
export async function reconcileLedger(db: Db): Promise<Reconciliation> {
  const missing = await query<{ invoice_id: string; allocation_id: string; opportunity_id: string; liable_party_id: string; closed_allocated_at: Date | null; transaction_currency: string }>(
    `SELECT i.invoice_id, i.allocation_id, i.opportunity_id, i.liable_party_id, co.closed_allocated_at, co.transaction_currency
       FROM invoice i
       JOIN allocation a ON a.allocation_id = i.allocation_id AND a.status = 'finalized'
       JOIN competition_opportunity co ON co.opportunity_id = i.opportunity_id AND co.outcome = 'closed_allocated'
       JOIN invoice_settlement s ON s.invoice_id = i.invoice_id AND ${UNWITHDRAWN}
      WHERE i.status <> 'voided'
        AND NOT EXISTS (SELECT 1 FROM party_volume_entry e
                         WHERE e.allocation_id = i.allocation_id AND e.trading_party_id = i.liable_party_id AND ${LIVE_CREDIT})
      ORDER BY i.invoice_id`,
    [],
    db,
  );
  const late = await query<{ entry_id: string; trading_party_id: string; qualified_at: Date; recorded_at: Date }>(
    `SELECT entry_id, trading_party_id, qualified_at, recorded_at FROM party_volume_entry
      WHERE entry_type <> 'reversal'
        AND (recorded_at AT TIME ZONE '${VOLUME_TIME_ZONE}')::date > (qualified_at AT TIME ZONE '${VOLUME_TIME_ZONE}')::date
      ORDER BY entry_seq`,
    [],
    db,
  );
  const unverified = await query<{ invoice_id: string }>(
    `SELECT i.invoice_id FROM invoice i
      WHERE i.status = 'settled' AND NOT EXISTS (SELECT 1 FROM invoice_settlement s WHERE s.invoice_id = i.invoice_id AND ${UNWITHDRAWN})
      ORDER BY i.invoice_id`,
    [],
    db,
  );
  const unsettled = await query<{ invoice_id: string }>(
    `SELECT i.invoice_id FROM invoice i
      WHERE i.status NOT IN ('settled', 'voided') AND EXISTS (SELECT 1 FROM invoice_settlement s WHERE s.invoice_id = i.invoice_id AND ${UNWITHDRAWN})
      ORDER BY i.invoice_id`,
    [],
    db,
  );
  const staleCredits = await query<{ entry_id: string; payment_confirmation_id: string; trading_party_id: string }>(
    `SELECT e.entry_id, e.payment_confirmation_id, e.trading_party_id FROM party_volume_entry e
      WHERE ${LIVE_CREDIT} AND EXISTS (SELECT 1 FROM volume_correction c WHERE c.payment_confirmation_id = e.payment_confirmation_id)
      ORDER BY e.entry_seq`,
    [],
    db,
  );
  const orphanWithdrawals = await query<{ correction_id: string; withdrawal_id: string; payment_confirmation_id: string; invoice_id: string }>(
    `SELECT c.correction_id, c.withdrawal_id, c.payment_confirmation_id, c.invoice_id FROM volume_correction c
      WHERE NOT EXISTS (SELECT 1 FROM invoice_settlement s WHERE s.payment_confirmation_id = c.payment_confirmation_id)
      ORDER BY c.created_at, c.correction_id`,
    [],
    db,
  );
  const several = await query<{ invoice_id: string }>(
    `SELECT s.invoice_id FROM invoice_settlement s WHERE ${UNWITHDRAWN} GROUP BY s.invoice_id HAVING count(*) > 1 ORDER BY s.invoice_id`,
    [],
    db,
  );
  const total = await query<{ n: string }>("SELECT count(*)::text AS n FROM party_volume_entry", [], db);
  return {
    timeZone: VOLUME_TIME_ZONE,
    historyComplete: await historyComplete(db),
    tradingPartyIdentityConfirmed: await tradingPartyIdentityConfirmed(db),
    missingCredits: missing.map((m) => ({
      invoiceId: m.invoice_id, allocationId: m.allocation_id, opportunityId: m.opportunity_id, tradingPartyId: m.liable_party_id,
      reason: m.transaction_currency !== "IRR" ? "non_irr_volume_disabled" : m.closed_allocated_at ? "credit_not_written" : "closed_time_not_recorded",
    })),
    lateEntries: late.map((l) => ({ entryId: l.entry_id, tradingPartyId: l.trading_party_id, qualifiedAt: l.qualified_at.toISOString(), recordedAt: l.recorded_at.toISOString() })),
    settledWithoutConfirmation: unverified.map((u) => u.invoice_id),
    unsettledWithConfirmation: unsettled.map((u) => u.invoice_id),
    creditsOfWithdrawnConfirmations: staleCredits.map((c) => ({ entryId: c.entry_id, paymentConfirmationId: c.payment_confirmation_id, tradingPartyId: c.trading_party_id })),
    withdrawalsWithoutConfirmation: orphanWithdrawals.map((w) => ({ correctionId: w.correction_id, withdrawalId: w.withdrawal_id, paymentConfirmationId: w.payment_confirmation_id, invoiceId: w.invoice_id })),
    invoicesWithSeveralConfirmations: several.map((s) => s.invoice_id),
    entryCount: Number(total[0].n),
  };
}

export type ImportRow = {
  invoiceId: string; allocationId: string; opportunityId: string; tradingPartyId: string; side: Side; amountIrr: string;
  paymentConfirmationId: string; confirmedAt: string; closedAllocatedAt: string; closedTimeSource: string;
};
export type ImportPlan = {
  rows: ImportRow[];
  refused: Array<{ invoiceId: string; reason: string }>;
  excluded: Array<{ invoiceId: string; opportunityId: string }>;
  alreadyCredited: number;
  totalsByTradingParty: Record<string, string>;
  /** SHA-256 of everything above. The import runs only for the hash that was approved. */
  reportSha256: string;
};

/**
 * Dry run of the historical import: what would be written, what is refused and why.
 * Sources are this service's own authoritative records: finalized allocations, their fee
 * invoices, recorded payment confirmations and the `competition.closed_allocated` event the
 * service emitted. An invoice whose settlement or closing time cannot be verified is refused,
 * never estimated. Synthetic and test records are excluded by the reviewed list of
 * opportunities passed in; no record is recognized as synthetic by guessing.
 */
export async function planHistoricalImport(db: Db, excludeOpportunityIds: string[] = []): Promise<ImportPlan> {
  const excludedSet = new Set(excludeOpportunityIds.map((id) => requireUuid(id, "excludeOpportunityIds")));
  const candidates = await query<{
    invoice_id: string; allocation_id: string; opportunity_id: string; liable_party_id: string; liable_side: Side; amount: string;
    status: string; transaction_currency: string; closed_allocated_at: Date | null; decided_at: string | null;
    payment_confirmation_id: string | null; confirmed_at: Date | null; credited: boolean;
  }>(
    `SELECT i.invoice_id, i.allocation_id, i.opportunity_id, i.liable_party_id, i.liable_side,
            (a.accepted_quantity * a.unit_price)::text AS amount, i.status, co.transaction_currency, co.closed_allocated_at,
            (SELECT o.payload->>'decided_at' FROM outbox_message o
              WHERE o.event_type = 'competition.closed_allocated' AND o.aggregate_id = i.opportunity_id
              ORDER BY o.created_at LIMIT 1) AS decided_at,
            s.payment_confirmation_id, s.confirmed_at,
            EXISTS (SELECT 1 FROM party_volume_entry e
                     WHERE e.allocation_id = i.allocation_id AND e.trading_party_id = i.liable_party_id AND ${LIVE_CREDIT}) AS credited
       FROM invoice i
       JOIN allocation a ON a.allocation_id = i.allocation_id AND a.status = 'finalized'
       JOIN competition_opportunity co ON co.opportunity_id = i.opportunity_id AND co.outcome = 'closed_allocated'
       LEFT JOIN invoice_settlement s ON s.invoice_id = i.invoice_id AND ${UNWITHDRAWN} AND ${EARLIEST_IN_FORCE}
      WHERE i.status = 'settled' OR s.payment_confirmation_id IS NOT NULL
      ORDER BY i.invoice_id`,
    [],
    db,
  );
  const rows: ImportRow[] = [];
  const refused: ImportPlan["refused"] = [];
  const excluded: ImportPlan["excluded"] = [];
  const totals = new Map<string, Frac>();
  let alreadyCredited = 0;
  for (const c of candidates) {
    if (c.credited) { alreadyCredited++; continue; }
    if (excludedSet.has(c.opportunity_id)) { excluded.push({ invoiceId: c.invoice_id, opportunityId: c.opportunity_id }); continue; }
    if (c.transaction_currency !== "IRR") { refused.push({ invoiceId: c.invoice_id, reason: "non_irr_volume_disabled" }); continue; }
    if (!c.payment_confirmation_id || !c.confirmed_at) { refused.push({ invoiceId: c.invoice_id, reason: "payment_confirmation_not_recorded" }); continue; }
    const decided = c.decided_at && Number.isFinite(Date.parse(c.decided_at)) ? new Date(Date.parse(c.decided_at)).toISOString() : null;
    const closed = c.closed_allocated_at ? c.closed_allocated_at.toISOString() : decided;
    if (!closed) { refused.push({ invoiceId: c.invoice_id, reason: "closed_time_unverifiable" }); continue; }
    rows.push({
      invoiceId: c.invoice_id, allocationId: c.allocation_id, opportunityId: c.opportunity_id, tradingPartyId: c.liable_party_id,
      side: c.liable_side, amountIrr: c.amount, paymentConfirmationId: c.payment_confirmation_id, confirmedAt: c.confirmed_at.toISOString(),
      closedAllocatedAt: closed, closedTimeSource: c.closed_allocated_at ? "competition_opportunity.closed_allocated_at" : "outbox:competition.closed_allocated",
    });
    totals.set(c.liable_party_id, (totals.get(c.liable_party_id) ?? Frac.ZERO).add(mustNumeric(c.amount)));
  }
  const totalsByTradingParty = Object.fromEntries([...totals.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, v.toDecimal()]));
  const body = { rows, refused, excluded, alreadyCredited, totalsByTradingParty };
  return { ...body, reportSha256: createHash("sha256").update(JSON.stringify(body)).digest("hex") };
}

/**
 * Runs the import for one approved dry-run report. The plan is computed again in the
 * transaction and must hash to the approved value, so nothing is imported that was not
 * reviewed. Repeating it writes nothing. The history is marked complete only when no row
 * was refused; otherwise the ledger stays incomplete and Tiered stays held.
 */
export async function executeHistoricalImport(
  input: { approvedReportSha256: string; approvalReference: string; excludeOpportunityIds?: string[] },
  clockFn: ClockFn = dbClock,
  /** For tests only: runs after the first plan and before the party locks, where a concurrent change could slip in. */
  beforeLocks: () => Promise<void> = async () => undefined,
  /**
   * The transaction the import runs in. The import is the only writer of `volume_ledger_milestone`,
   * which the service's runtime database role may read but not write: the owner-authorized import
   * runs on its own connection, under the role that holds that one extra privilege. With the
   * default, the runtime connection, the import fails at the milestone and changes nothing.
   */
  transaction: <T>(fn: (db: PoolClient) => Promise<T>) => Promise<T> = withTransaction,
): Promise<{ imported: number; historyComplete: boolean; reportSha256: string }> {
  const reference = typeof input.approvalReference === "string" ? input.approvalReference.trim() : "";
  if (reference.length < 3 || reference.length > 500) throw badRequest("APPROVAL_REFERENCE_REQUIRED", "The owner's approval reference is required");
  return transaction(async (db) => {
    const clock = await clockFn(db);
    await db.query("SELECT pg_advisory_xact_lock(169)");
    // The first plan only says which parties to lock. A withdrawal or a credit that commits before the
    // locks are held would leave it stale, so the plan that is executed is computed again under them.
    const early = await planHistoricalImport(db, input.excludeOpportunityIds ?? []);
    if (early.reportSha256 !== input.approvedReportSha256) {
      throw conflict("IMPORT_REPORT_CHANGED", "The data no longer matches the approved dry-run report", { reportSha256: early.reportSha256 });
    }
    await beforeLocks();
    await lockParties(db, early.rows.map((r) => r.tradingPartyId));
    const plan = await planHistoricalImport(db, input.excludeOpportunityIds ?? []);
    if (plan.reportSha256 !== input.approvedReportSha256) {
      throw conflict("IMPORT_REPORT_CHANGED", "The data changed while the import was starting; nothing was imported", { reportSha256: plan.reportSha256 });
    }
    let imported = 0;
    for (const row of plan.rows) {
      await query(
        "UPDATE competition_opportunity SET closed_allocated_at = $2 WHERE opportunity_id = $1 AND closed_allocated_at IS NULL",
        [row.opportunityId, row.closedAllocatedAt],
        db,
      );
      const written = await appendCredit(
        db,
        {
          invoice_id: row.invoiceId, allocation_id: row.allocationId, opportunity_id: row.opportunityId, liable_party_id: row.tradingPartyId,
          liable_side: row.side, amount: row.amountIrr, closed_allocated_at: new Date(row.closedAllocatedAt),
          payment_confirmation_id: row.paymentConfirmationId, confirmed_at: new Date(row.confirmedAt), source_event_id: null,
        },
        "import",
        clock,
        { import: { reportSha256: plan.reportSha256, approvalReference: reference, closedTimeSource: row.closedTimeSource } },
      );
      if (written) imported++;
    }
    let complete = await historyComplete(db);
    if (!complete && plan.refused.length === 0) {
      await query(
        `INSERT INTO volume_ledger_milestone (milestone, report_sha256, approval_reference, detail, created_at)
         VALUES ('history_complete', $1, $2, $3::jsonb, $4) ON CONFLICT (milestone) DO NOTHING`,
        [plan.reportSha256, reference, JSON.stringify({ imported, excluded: plan.excluded.length, alreadyCredited: plan.alreadyCredited }), clock.iso],
        db,
      );
      complete = true;
    }
    return { imported, historyComplete: complete, reportSha256: plan.reportSha256 };
  });
}
