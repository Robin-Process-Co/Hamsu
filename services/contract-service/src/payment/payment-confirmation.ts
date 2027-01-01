import { randomUUID } from "crypto";
import { query, withTransaction } from "../infra/db";
import { badRequest, conflict, notFound, requireUuid, unavailable, unprocessable } from "../infra/errors";
import { enqueueEvent } from "../infra/outbox";
import { requireTestParty } from "../infra/party-test-standing-port";

/**
 * Authoritative payment confirmation (Decisions D-063, D-110, D-174 to D-176).
 *
 * The persisted `payment_confirmation` row is the financial fact. `payment.confirmed` is
 * written to the outbox in the same transaction and repeats the row; it is never the
 * source of the fact.
 *
 * Nothing in the service calls this yet. It has no route: the confirming command needs the
 * operator authorization contract and the invoice read below, and neither is available.
 */

export const PAYMENT_CONFIRMED = "payment.confirmed";
/** Version of the `payment.confirmed` payload this producer writes. */
export const PAYMENT_CONFIRMED_SCHEMA_VERSION = 1;
export const PAYMENT_CONFIRMATION_WITHDRAWN = "payment.confirmation_withdrawn";
export const PAYMENT_CONFIRMATION_WITHDRAWN_SCHEMA_VERSION = 1;

const INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/;
/**
 * Reads one ISO-8601 instant with an explicit offset, or returns null. A time without an
 * offset is not read as local time, and a date that does not exist is not rolled over.
 */
export function parseInstant(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const m = INSTANT.exec(value);
  if (!m) return null;
  const [year, month, day, hour, minute, second] = m.slice(1, 7).map(Number);
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  if (m[8] !== "Z" && (Number(m[8].slice(1, 3)) > 14 || Number(m[8].slice(4, 6)) > 59)) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** What the invoice owner (`competition-service`, `PG-competition`) states about one fee invoice. */
export type InvoiceFacts = {
  invoiceId: string;
  allocationId: string;
  liablePartyId: string;
  /** Fee amount of the invoice as a decimal string. */
  amount: string;
  currency: string;
  status: string;
  /** The internal reference `INV-<year>-<number>` (D-180). Absent when the owner does not state it. Never a credential. */
  invoiceNumber?: string | null;
  /** True for a test invoice of a listed test account (D-362 item 4). Absent when the owner does not state it. */
  syntheticTest?: boolean;
  /** Payment deadline of the fee debt, ISO-8601; null while none is recorded or the restriction is paused (D-289). */
  dueAt?: string | null;
  restrictionPaused?: boolean | null;
  /** The text in force that tells the payer where the fee is paid, and whether it is a test. Null or absent: none is shown. */
  feeAccountText?: { text: string; test: boolean } | null;
};

/** Read of the invoice from its owner. This service keeps no copy of invoice amounts. */
export type InvoiceReadPort = { invoice(invoiceId: string): Promise<InvoiceFacts | null> };

/** No approved invoice read exists yet, so nothing can be confirmed: fail closed. */
const unavailableInvoiceRead: InvoiceReadPort = {
  async invoice() {
    throw unavailable("INVOICE_SOURCE_UNAVAILABLE", "The invoice cannot be read from its owner");
  },
};
let invoiceRead: InvoiceReadPort = unavailableInvoiceRead;
/** Installs the invoice read; `null` restores the fail-closed default. */
export function setInvoiceReadPort(port: InvoiceReadPort | null): void {
  invoiceRead = port ?? unavailableInvoiceRead;
}

/** The invoice as its owner states it now, for the other payment modules. Null when the owner knows none. */
export const invoiceFacts = (invoiceId: string): Promise<InvoiceFacts | null> => invoiceRead.invoice(invoiceId);

/** Invoice states in which a full settlement can still be confirmed. */
const CONFIRMABLE_INVOICE_STATUS = new Set(["issued", "debt_posted", "partially_paid"]);
const DECIMAL = /^(0|[1-9]\d*)(\.\d+)?$/;

export type ConfirmPaymentInput = {
  /** Identifier of this command. The same identifier always returns the first result. */
  requestId: string;
  invoiceId: string;
  /** When the funds were received, from the bank evidence. ISO-8601 with an offset. */
  paidAt: string;
  /** The authenticated operator. Supplied by the authorization layer, never by the request body. */
  actorId: string;
  justification?: string | null;
  /** Where the bank evidence this confirmation rests on is kept. The Admin command requires it. */
  evidenceReference?: string | null;
  /** The Admin client the command came through (D-161 item 6). */
  clientId?: string | null;
  correlationId?: string | null;
};

export type ConfirmPaymentResult = {
  paymentConfirmationId: string;
  invoiceId: string;
  confirmedAt: string;
  /** True when this call repeated an earlier command and wrote nothing. */
  replayed: boolean;
};

type Row = {
  payment_confirmation_id: string; invoice_id: string; paid_at: Date; confirmed_at: Date; confirmed_by_actor_id: string;
  evidence_reference: string | null; justification: string | null;
};

async function byRequest(requestId: string): Promise<Row | null> {
  const rows = await query<Row>(
    `SELECT payment_confirmation_id, invoice_id, paid_at, confirmed_at, confirmed_by_actor_id, evidence_reference, justification
       FROM payment_confirmation WHERE request_id = $1`,
    [requestId],
  );
  return rows[0] ?? null;
}

function replay(existing: Row, invoiceId: string, paidAt: Date, actorId: string, evidenceReference: string | null, justification: string | null): ConfirmPaymentResult {
  // A repeat says the same thing again. Another evidence reference or another justification under the same
  // identifier is another statement, and answering it with the first result would hide that it was not recorded.
  if (existing.invoice_id !== invoiceId || existing.paid_at.getTime() !== paidAt.getTime() || existing.confirmed_by_actor_id !== actorId ||
    existing.evidence_reference !== evidenceReference || existing.justification !== justification) {
    throw conflict("REQUEST_ID_REUSED", "This request identifier was used for another confirmation");
  }
  return {
    paymentConfirmationId: existing.payment_confirmation_id, invoiceId, confirmedAt: existing.confirmed_at.toISOString(), replayed: true,
  };
}

/**
 * Records that one fee invoice was fully settled and queues `payment.confirmed`.
 *
 * - The confirmation time is the service clock; no caller can state it. The payment time is
 *   stated from the bank evidence and is refused when it is later than the service clock
 *   (Decision D-174): no tolerance, no override for any operator. A scheduled payment is
 *   therefore never a confirmation.
 * - Amount, currency, allocation and liable party are read from the invoice owner. They are
 *   never taken from the caller.
 * - One confirmation in force per invoice. A partial payment is not a confirmation.
 */
export async function confirmPayment(input: ConfirmPaymentInput, clock: () => Date = () => new Date()): Promise<ConfirmPaymentResult> {
  const requestId = requireUuid(input.requestId, "requestId");
  const invoiceId = requireUuid(input.invoiceId, "invoiceId");
  const actorId = typeof input.actorId === "string" ? input.actorId.trim() : "";
  if (!actorId) throw badRequest("VALIDATION_FAILED", "actorId is required");
  const paidAt = parseInstant(input.paidAt);
  if (!paidAt) throw badRequest("VALIDATION_FAILED", "paidAt must be an ISO-8601 time with an offset");

  const evidenceReference = input.evidenceReference?.trim() || null;
  const justification = input.justification?.trim() || null;
  const earlier = await byRequest(requestId);
  if (earlier) return replay(earlier, invoiceId, paidAt, actorId, evidenceReference, justification);

  const confirmedAt = clock();
  if (paidAt.getTime() > confirmedAt.getTime()) {
    throw unprocessable("PAYMENT_DATED_IN_FUTURE", "A payment that has not happened yet cannot be confirmed");
  }

  const invoice = await invoiceRead.invoice(invoiceId);
  if (!invoice) throw notFound("Invoice not found");
  if (invoice.invoiceId !== invoiceId) throw unavailable("INVOICE_SOURCE_UNAVAILABLE", "The invoice owner answered for another invoice");
  if (invoice.currency !== "IRR") throw unprocessable("CURRENCY_NOT_ENABLED", "Only IRR invoices can be confirmed");
  if (!DECIMAL.test(invoice.amount) || Number(invoice.amount) <= 0) {
    throw unprocessable("INVOICE_AMOUNT_INVALID", "The invoice has no positive amount to confirm");
  }
  if (!CONFIRMABLE_INVOICE_STATUS.has(invoice.status)) {
    // The same request may have been recorded since the first look, and its own confirmation may be what
    // settled the invoice: then this is its repeat, not a refusal.
    const meanwhile = await byRequest(requestId);
    if (meanwhile) return replay(meanwhile, invoiceId, paidAt, actorId, evidenceReference, justification);
    throw conflict("INVOICE_NOT_CONFIRMABLE", "The invoice is not open for confirmation", { status: invoice.status });
  }
  const allocationId = requireUuid(invoice.allocationId, "allocationId");
  const liablePartyId = requireUuid(invoice.liablePartyId, "liablePartyId");
  // D-362: where only test accounts may act, a payment is confirmed only for a party identity reports as one now.
  await requireTestParty(liablePartyId);

  const paymentConfirmationId = randomUUID();
  try {
    await withTransaction(async (db) => {
      const stored = await query<{ amount: string }>(
        `INSERT INTO payment_confirmation
           (payment_confirmation_id, invoice_id, allocation_id, liable_party_id, status, confirmed_by_actor_id, justification,
            confirmed_at, paid_at, amount, currency, request_id, correlation_id, evidence_reference, confirmed_by_client_id)
         VALUES ($1, $2, $3, $4, 'succeeded', $5, $6, $7, $8, $9::numeric, 'IRR', $10, $11, $12, $13)
         RETURNING amount::text AS amount`,
        [
          paymentConfirmationId, invoiceId, allocationId, liablePartyId, actorId, justification,
          confirmedAt, paidAt, invoice.amount, requestId, input.correlationId ?? null,
          evidenceReference, input.clientId ?? null,
        ],
        db,
      );
      // The event is built from what was stored, in the same transaction.
      await enqueueEvent(db, {
        eventType: PAYMENT_CONFIRMED,
        aggregateId: invoiceId,
        actorId,
        correlationId: input.correlationId ?? null,
        schemaVersion: PAYMENT_CONFIRMED_SCHEMA_VERSION,
        payload: {
          payment_confirmation_id: paymentConfirmationId,
          invoice_id: invoiceId,
          allocation_id: allocationId,
          trading_party_id: liablePartyId,
          amount: stored[0].amount,
          currency: "IRR",
          paid_at: paidAt.toISOString(),
          confirmed_at: confirmedAt.toISOString(),
          fully_settled: true,
          causation_id: requestId,
        },
      });
    });
  } catch (err) {
    const pg = err as { code?: string; constraint?: string };
    if (pg.code !== "23505") throw err;
    // The same command arrived twice at once: the other one wrote the row.
    const winner = await byRequest(requestId);
    if (winner) return replay(winner, invoiceId, paidAt, actorId, evidenceReference, justification);
    if (pg.constraint === "payment_confirmation_one_effective") {
      throw conflict("INVOICE_ALREADY_CONFIRMED", "This invoice already has a confirmation in force");
    }
    throw err;
  }
  return { paymentConfirmationId, invoiceId, confirmedAt: confirmedAt.toISOString(), replayed: false };
}

export type WithdrawConfirmationInput = {
  /** Identifier of this command. The same identifier always returns the first result. */
  requestId: string;
  paymentConfirmationId: string;
  /** Why the confirmation should not stand. Required. */
  reason: string;
  /** Reference to the evidence held outside this service. Never the evidence itself. */
  evidenceReference?: string | null;
  /** The authenticated Super Admin. Supplied by the authorization layer, never by the request body. */
  actorId: string;
  correlationId?: string | null;
};
export type WithdrawConfirmationResult = { withdrawalId: string; paymentConfirmationId: string; invoiceId: string; withdrawnAt: string; replayed: boolean };

type WithdrawalRow = { withdrawal_id: string; payment_confirmation_id: string; invoice_id: string; reason: string; withdrawn_by_actor_id: string; withdrawn_at: Date };

async function withdrawalByRequest(requestId: string): Promise<WithdrawalRow | null> {
  const rows = await query<WithdrawalRow>(
    `SELECT withdrawal_id, payment_confirmation_id, invoice_id, reason, withdrawn_by_actor_id, withdrawn_at
       FROM payment_confirmation_withdrawal WHERE request_id = $1`,
    [requestId],
  );
  return rows[0] ?? null;
}

function replayWithdrawal(existing: WithdrawalRow, paymentConfirmationId: string, reason: string, actorId: string): WithdrawConfirmationResult {
  if (existing.payment_confirmation_id !== paymentConfirmationId || existing.reason !== reason || existing.withdrawn_by_actor_id !== actorId) {
    throw conflict("REQUEST_ID_REUSED", "This request identifier was used for another withdrawal");
  }
  return {
    withdrawalId: existing.withdrawal_id, paymentConfirmationId, invoiceId: existing.invoice_id,
    withdrawnAt: existing.withdrawn_at.toISOString(), replayed: true,
  };
}

/**
 * Withdraws one confirmation (Decisions D-168 and D-175) and queues `payment.confirmation_withdrawn`.
 *
 * - The confirmation row stays exactly as it was. The withdrawal is a new, append-only record
 *   naming it, with the operator, the reason and the service clock.
 * - One withdrawal per confirmation. After it the invoice may be confirmed again, as a new
 *   confirmation with a new identifier.
 * - This is an administrative statement, not a bank refund. It cancels no contract,
 *   allocation or commitment; the event carries neither the reason nor any evidence.
 *
 * Nothing calls this yet and it has no route. Only the singleton Super Admin may use it,
 * verified by the operator authorization contract, which this function does not replace.
 */
export async function withdrawPaymentConfirmation(input: WithdrawConfirmationInput, clock: () => Date = () => new Date()): Promise<WithdrawConfirmationResult> {
  const requestId = requireUuid(input.requestId, "requestId");
  const paymentConfirmationId = requireUuid(input.paymentConfirmationId, "paymentConfirmationId");
  const actorId = typeof input.actorId === "string" ? input.actorId.trim() : "";
  if (!actorId) throw badRequest("VALIDATION_FAILED", "actorId is required");
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (!reason) throw badRequest("CORRECTION_REASON_REQUIRED", "A reason is required");
  if (reason.length > 2000) throw badRequest("VALIDATION_FAILED", "reason is too long");

  const earlier = await withdrawalByRequest(requestId);
  if (earlier) return replayWithdrawal(earlier, paymentConfirmationId, reason, actorId);

  const confirmations = await query<{ invoice_id: string; allocation_id: string; liable_party_id: string; status: string; amount: string }>(
    `SELECT invoice_id, allocation_id, liable_party_id, status, amount::text AS amount
       FROM payment_confirmation WHERE payment_confirmation_id = $1`,
    [paymentConfirmationId],
  );
  const confirmation = confirmations[0];
  if (!confirmation) throw notFound("Payment confirmation not found");
  // D-362: the same gate as the confirmation it withdraws. A repeat of a finished withdrawal was answered above.
  await requireTestParty(confirmation.liable_party_id);
  if (confirmation.status !== "succeeded") throw conflict("CONFIRMATION_NOT_WITHDRAWABLE", "Only a successful confirmation can be withdrawn");

  const withdrawalId = randomUUID();
  const withdrawnAt = clock();
  try {
    await withTransaction(async (db) => {
      await query(
        `INSERT INTO payment_confirmation_withdrawal
           (withdrawal_id, payment_confirmation_id, invoice_id, reason, evidence_reference, withdrawn_by_actor_id, withdrawn_at, request_id, correlation_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          withdrawalId, paymentConfirmationId, confirmation.invoice_id, reason, input.evidenceReference?.trim() || null, actorId, withdrawnAt,
          requestId, input.correlationId ?? null,
        ],
        db,
      );
      await enqueueEvent(db, {
        eventType: PAYMENT_CONFIRMATION_WITHDRAWN,
        aggregateId: confirmation.invoice_id,
        actorId,
        correlationId: input.correlationId ?? null,
        schemaVersion: PAYMENT_CONFIRMATION_WITHDRAWN_SCHEMA_VERSION,
        payload: {
          withdrawal_id: withdrawalId,
          payment_confirmation_id: paymentConfirmationId,
          invoice_id: confirmation.invoice_id,
          allocation_id: confirmation.allocation_id,
          trading_party_id: confirmation.liable_party_id,
          amount: confirmation.amount,
          currency: "IRR",
          withdrawn_at: withdrawnAt.toISOString(),
          causation_id: requestId,
        },
      });
    });
  } catch (err) {
    const pg = err as { code?: string; constraint?: string };
    if (pg.code !== "23505") throw err;
    const winner = await withdrawalByRequest(requestId);
    if (winner) return replayWithdrawal(winner, paymentConfirmationId, reason, actorId);
    throw conflict("CONFIRMATION_ALREADY_WITHDRAWN", "This confirmation was already withdrawn");
  }
  return { withdrawalId, paymentConfirmationId, invoiceId: confirmation.invoice_id, withdrawnAt: withdrawnAt.toISOString(), replayed: false };
}
