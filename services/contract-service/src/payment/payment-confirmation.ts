import { randomUUID } from "crypto";
import { query, withTransaction } from "../infra/db";
import { badRequest, conflict, notFound, requireUuid, unavailable, unprocessable } from "../infra/errors";
import { enqueueEvent } from "../infra/outbox";

/**
 * Authoritative payment confirmation (Decisions D-063 and D-110).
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

/** What the invoice owner (`competition-service`, `PG-competition`) states about one fee invoice. */
export type InvoiceFacts = {
  invoiceId: string;
  allocationId: string;
  liablePartyId: string;
  /** Fee amount of the invoice as a decimal string. */
  amount: string;
  currency: string;
  status: string;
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
  correlationId?: string | null;
};

export type ConfirmPaymentResult = {
  paymentConfirmationId: string;
  invoiceId: string;
  confirmedAt: string;
  /** True when this call repeated an earlier command and wrote nothing. */
  replayed: boolean;
};

type Row = { payment_confirmation_id: string; invoice_id: string; paid_at: Date; confirmed_at: Date; confirmed_by_actor_id: string };

async function byRequest(requestId: string): Promise<Row | null> {
  const rows = await query<Row>(
    `SELECT payment_confirmation_id, invoice_id, paid_at, confirmed_at, confirmed_by_actor_id
       FROM payment_confirmation WHERE request_id = $1`,
    [requestId],
  );
  return rows[0] ?? null;
}

function replay(existing: Row, invoiceId: string, paidAt: Date, actorId: string): ConfirmPaymentResult {
  if (existing.invoice_id !== invoiceId || existing.paid_at.getTime() !== paidAt.getTime() || existing.confirmed_by_actor_id !== actorId) {
    throw conflict("REQUEST_ID_REUSED", "This request identifier was used for another confirmation");
  }
  return {
    paymentConfirmationId: existing.payment_confirmation_id, invoiceId, confirmedAt: existing.confirmed_at.toISOString(), replayed: true,
  };
}

/**
 * Records that one fee invoice was fully settled and queues `payment.confirmed`.
 *
 * - The confirmation time is the service clock. The payment time is stated from the bank
 *   evidence and may not be later than the service clock (PROPOSED rule, not yet a decision).
 * - Amount, currency, allocation and liable party are read from the invoice owner. They are
 *   never taken from the caller.
 * - One successful confirmation per invoice. A partial payment is not a confirmation.
 */
export async function confirmPayment(input: ConfirmPaymentInput, clock: () => Date = () => new Date()): Promise<ConfirmPaymentResult> {
  const requestId = requireUuid(input.requestId, "requestId");
  const invoiceId = requireUuid(input.invoiceId, "invoiceId");
  const actorId = typeof input.actorId === "string" ? input.actorId.trim() : "";
  if (!actorId) throw badRequest("VALIDATION_FAILED", "actorId is required");
  const paidAt = new Date(typeof input.paidAt === "string" ? input.paidAt : "");
  if (Number.isNaN(paidAt.getTime()) || !/(Z|[+-]\d{2}:\d{2})$/.test(input.paidAt)) {
    throw badRequest("VALIDATION_FAILED", "paidAt must be an ISO-8601 time with an offset");
  }

  const earlier = await byRequest(requestId);
  if (earlier) return replay(earlier, invoiceId, paidAt, actorId);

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
    throw conflict("INVOICE_NOT_CONFIRMABLE", "The invoice is not open for confirmation", { status: invoice.status });
  }
  const allocationId = requireUuid(invoice.allocationId, "allocationId");
  const liablePartyId = requireUuid(invoice.liablePartyId, "liablePartyId");

  const paymentConfirmationId = randomUUID();
  try {
    await withTransaction(async (db) => {
      const stored = await query<{ amount: string }>(
        `INSERT INTO payment_confirmation
           (payment_confirmation_id, invoice_id, allocation_id, liable_party_id, status, confirmed_by_actor_id, justification,
            confirmed_at, paid_at, amount, currency, request_id, correlation_id)
         VALUES ($1, $2, $3, $4, 'succeeded', $5, $6, $7, $8, $9::numeric, 'IRR', $10, $11)
         RETURNING amount::text AS amount`,
        [
          paymentConfirmationId, invoiceId, allocationId, liablePartyId, actorId, input.justification?.trim() || null,
          confirmedAt, paidAt, invoice.amount, requestId, input.correlationId ?? null,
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
    if (winner) return replay(winner, invoiceId, paidAt, actorId);
    if (pg.constraint === "payment_confirmation_one_success_idx") {
      throw conflict("INVOICE_ALREADY_CONFIRMED", "This invoice already has a successful confirmation");
    }
    throw err;
  }
  return { paymentConfirmationId, invoiceId, confirmedAt: confirmedAt.toISOString(), replayed: false };
}
