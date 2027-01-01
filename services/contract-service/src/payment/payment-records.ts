import { query } from "../infra/db";
import { badRequest, notFound, requireUuid } from "../infra/errors";
import { invoiceFacts, parseInstant, PAYMENT_CONFIRMATION_WITHDRAWN, PAYMENT_CONFIRMED } from "./payment-confirmation";

/**
 * The authoritative record of payment confirmations and their withdrawals, as other services may
 * need it to reconcile (FEE-settlement-integration.md B.4), and the outcome of a command by its
 * request id. Reads only. No route serves these yet: the service-to-service read needs the
 * audiences of part I-4.
 *
 * Never part of an answer: the reason of a withdrawal, its evidence reference, the justification
 * of a confirmation and the operator (D-179).
 */
export type PaymentRecord = {
  paymentConfirmationId: string;
  invoiceId: string;
  allocationId: string;
  tradingPartyId: string;
  amount: string;
  currency: string;
  paidAt: string;
  confirmedAt: string;
  /** This service's event for the confirmation and whether the broker has confirmed it. */
  event: { eventId: string; published: boolean } | null;
  withdrawal: { withdrawalId: string; withdrawnAt: string; event: { eventId: string; published: boolean } | null } | null;
};

const PAGE_MAX = 500;

/**
 * Successful confirmations whose `confirmed_at` lies in [from, before), each with its withdrawal if
 * it has one (whenever that was recorded), ordered by confirmation id. `next` is the id to pass as
 * `after`; `null` when the period is exhausted.
 */
export async function listPaymentRecords(input: { from: string; before: string; after?: string | null; limit?: number }): Promise<{ records: PaymentRecord[]; next: string | null }> {
  const from = parseInstant(input.from);
  const before = parseInstant(input.before);
  if (!from || !before || from.getTime() >= before.getTime()) throw badRequest("VALIDATION_FAILED", "from and before must be ISO-8601 times with an offset, from earlier than before");
  const after = input.after ? requireUuid(input.after, "after") : null;
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? PAGE_MAX), 1), PAGE_MAX);
  const rows = await query<{
    payment_confirmation_id: string; invoice_id: string; allocation_id: string; liable_party_id: string; amount: string; currency: string;
    paid_at: Date; confirmed_at: Date; event_id: string | null; event_status: string | null;
    withdrawal_id: string | null; withdrawn_at: Date | null; w_event_id: string | null; w_event_status: string | null;
  }>(
    `SELECT pc.payment_confirmation_id, pc.invoice_id, pc.allocation_id, pc.liable_party_id, pc.amount::text AS amount, pc.currency,
            pc.paid_at, pc.confirmed_at, ce.event_id, ce.status AS event_status,
            w.withdrawal_id, w.withdrawn_at, we.event_id AS w_event_id, we.status AS w_event_status
       FROM payment_confirmation pc
       LEFT JOIN payment_confirmation_withdrawal w ON w.payment_confirmation_id = pc.payment_confirmation_id
       LEFT JOIN outbox_message ce ON ce.aggregate_id = pc.invoice_id AND ce.event_type = $5
                                  AND ce.payload->>'payment_confirmation_id' = pc.payment_confirmation_id::text
       LEFT JOIN outbox_message we ON we.aggregate_id = pc.invoice_id AND we.event_type = $6
                                  AND we.payload->>'withdrawal_id' = w.withdrawal_id::text
      WHERE pc.status = 'succeeded' AND pc.confirmed_at >= $1 AND pc.confirmed_at < $2
        AND ($3::uuid IS NULL OR pc.payment_confirmation_id > $3::uuid)
      ORDER BY pc.payment_confirmation_id
      LIMIT $4`,
    [from, before, after, limit + 1, PAYMENT_CONFIRMED, PAYMENT_CONFIRMATION_WITHDRAWN],
  );
  const page = rows.slice(0, limit);
  const event = (id: string | null, status: string | null) => (id ? { eventId: id, published: status === "published" } : null);
  return {
    records: page.map((r) => ({
      paymentConfirmationId: r.payment_confirmation_id, invoiceId: r.invoice_id, allocationId: r.allocation_id, tradingPartyId: r.liable_party_id,
      amount: r.amount, currency: r.currency, paidAt: r.paid_at.toISOString(), confirmedAt: r.confirmed_at.toISOString(),
      event: event(r.event_id, r.event_status),
      withdrawal: r.withdrawal_id && r.withdrawn_at
        ? { withdrawalId: r.withdrawal_id, withdrawnAt: r.withdrawn_at.toISOString(), event: event(r.w_event_id, r.w_event_status) }
        : null,
    })),
    next: rows.length > limit ? page[page.length - 1].payment_confirmation_id : null,
  };
}

/**
 * Whether the payment record of one invoice and the invoice at its owner say the same (step 15 of
 * the primary scenario). It compares and reports; it writes, sends and repairs nothing.
 *
 * - `consistent`: a confirmation is in force and the owner states the invoice as settled, or none
 *   is in force and the owner does not.
 * - `confirmation_not_applied`: a confirmation is in force here and the owner does not state the
 *   invoice as settled: the event is not published yet, was not consumed, or is held there.
 * - `withdrawal_not_applied`: every confirmation was withdrawn here and the owner still states
 *   the invoice as settled.
 * - `settled_without_confirmation`: the owner states it as settled and no confirmation exists here.
 * - `settled_unverified_after_withdrawal`: a confirmation is in force and the owner states the
 *   invoice as settled, but an earlier confirmation was withdrawn here. The owner does not state which
 *   confirmation settled the invoice, so it may still stand on the withdrawn one: not answered as consistent.
 * - `confirmation_on_voided_invoice`: a confirmation is in force for an invoice its owner states as voided.
 */
export type InvoicePaymentState = {
  invoiceId: string;
  /** As the owner states it at this moment. `number`, `dueAt` are null and `syntheticTest` false when it states none. */
  invoice: { number: string | null; status: string; amount: string; currency: string; syntheticTest: boolean; dueAt: string | null };
  /** In the order they were recorded. Referred to by position: no identifier, reason, evidence, justification or operator (D-179). */
  confirmations: Array<{
    position: number; paidAt: string; confirmedAt: string; amount: string; currency: string; eventPublished: boolean | null;
    withdrawnAt: string | null; withdrawalEventPublished: boolean | null;
  }>;
  confirmationInForce: boolean;
  state: "consistent" | "confirmation_not_applied" | "withdrawal_not_applied" | "settled_without_confirmation"
    | "settled_unverified_after_withdrawal" | "confirmation_on_voided_invoice";
};

/**
 * The comparison for one invoice. The invoice is read from its owner at this moment: when that
 * read fails the error goes to the caller, and nothing is ever answered as consistent without it.
 * The owner's answer and the records here are two reads, not one snapshot: an operator reads
 * again before acting on a difference.
 */
export async function invoicePaymentState(invoiceId: string): Promise<InvoicePaymentState> {
  const id = requireUuid(invoiceId, "invoiceId");
  const facts = await invoiceFacts(id);
  if (!facts) throw notFound("Invoice not found");
  const rows = await query<{
    amount: string; currency: string; paid_at: Date; confirmed_at: Date; event_status: string | null; withdrawn_at: Date | null; w_event_status: string | null;
  }>(
    `SELECT pc.amount::text AS amount, pc.currency, pc.paid_at, pc.confirmed_at, ce.status AS event_status, w.withdrawn_at, we.status AS w_event_status
       FROM payment_confirmation pc
       LEFT JOIN payment_confirmation_withdrawal w ON w.payment_confirmation_id = pc.payment_confirmation_id
       LEFT JOIN outbox_message ce ON ce.aggregate_id = pc.invoice_id AND ce.event_type = $2
                                  AND ce.payload->>'payment_confirmation_id' = pc.payment_confirmation_id::text
       LEFT JOIN outbox_message we ON we.aggregate_id = pc.invoice_id AND we.event_type = $3
                                  AND we.payload->>'withdrawal_id' = w.withdrawal_id::text
      WHERE pc.invoice_id = $1 AND pc.status = 'succeeded'
      ORDER BY pc.confirmed_at, pc.payment_confirmation_id`,
    [id, PAYMENT_CONFIRMED, PAYMENT_CONFIRMATION_WITHDRAWN],
  );
  const published = (status: string | null) => (status === null ? null : status === "published");
  const confirmationInForce = rows.some((r) => r.withdrawn_at === null);
  const settled = facts.status === "settled";
  return {
    invoiceId: id,
    invoice: {
      number: facts.invoiceNumber ?? null, status: facts.status, amount: facts.amount, currency: facts.currency,
      syntheticTest: facts.syntheticTest === true, dueAt: facts.dueAt ?? null,
    },
    confirmations: rows.map((r, index) => ({
      position: index + 1, paidAt: r.paid_at.toISOString(), confirmedAt: r.confirmed_at.toISOString(), amount: r.amount, currency: r.currency,
      eventPublished: published(r.event_status),
      withdrawnAt: r.withdrawn_at ? r.withdrawn_at.toISOString() : null,
      withdrawalEventPublished: r.withdrawn_at ? published(r.w_event_status) : null,
    })),
    confirmationInForce,
    state: confirmationInForce && facts.status === "voided" ? "confirmation_on_voided_invoice"
      : confirmationInForce && settled && rows.some((r) => r.withdrawn_at !== null) ? "settled_unverified_after_withdrawal"
      : confirmationInForce === settled ? "consistent"
      : confirmationInForce ? "confirmation_not_applied"
      : rows.length > 0 ? "withdrawal_not_applied" : "settled_without_confirmation",
  };
}

export type CommandOutcome =
  | { kind: "confirmation"; paymentConfirmationId: string; invoiceId: string; recordedAt: string }
  | { kind: "withdrawal"; withdrawalId: string; paymentConfirmationId: string; invoiceId: string; recordedAt: string };

/**
 * What a command with this request id did. `null` means that nothing is recorded under it at the
 * time of the read. That is final only once the command can no longer be running: a command still
 * in progress may commit after this read, so a caller asks again after the command's own time
 * limit before it treats `null` as "nothing happened". This is the authoritative read after an
 * unknown outcome (a timeout, a 504); the command itself is never sent again to find out.
 */
export async function commandOutcome(requestId: string): Promise<CommandOutcome | null> {
  const id = requireUuid(requestId, "requestId");
  const confirmed = await query<{ payment_confirmation_id: string; invoice_id: string; confirmed_at: Date }>(
    "SELECT payment_confirmation_id, invoice_id, confirmed_at FROM payment_confirmation WHERE request_id = $1", [id],
  );
  if (confirmed[0]) {
    return { kind: "confirmation", paymentConfirmationId: confirmed[0].payment_confirmation_id, invoiceId: confirmed[0].invoice_id, recordedAt: confirmed[0].confirmed_at.toISOString() };
  }
  const withdrawn = await query<{ withdrawal_id: string; payment_confirmation_id: string; invoice_id: string; withdrawn_at: Date }>(
    "SELECT withdrawal_id, payment_confirmation_id, invoice_id, withdrawn_at FROM payment_confirmation_withdrawal WHERE request_id = $1", [id],
  );
  if (withdrawn[0]) {
    return {
      kind: "withdrawal", withdrawalId: withdrawn[0].withdrawal_id, paymentConfirmationId: withdrawn[0].payment_confirmation_id,
      invoiceId: withdrawn[0].invoice_id, recordedAt: withdrawn[0].withdrawn_at.toISOString(),
    };
  }
  return null;
}

/**
 * Puts events that were already published back in line, with their own `event_id` and payload, for
 * the case that a reconciliation shows a consumer never applied them. It repeats the delivery of a
 * recorded fact, not a command: no confirmation or withdrawal is created, and a consumer that has
 * the fact writes nothing. Returns how many events were queued again.
 */
export async function resendPaymentEvents(eventIds: string[]): Promise<number> {
  const ids = eventIds.map((id) => requireUuid(id, "eventId"));
  if (ids.length === 0) return 0;
  const rows = await query(
    `UPDATE outbox_message SET status = 'pending', last_error = NULL
      WHERE event_id = ANY($1::uuid[]) AND status = 'published' AND event_type IN ($2, $3)
      RETURNING event_id`,
    [ids, PAYMENT_CONFIRMED, PAYMENT_CONFIRMATION_WITHDRAWN],
  );
  return rows.length;
}
