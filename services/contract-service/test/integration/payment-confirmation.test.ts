import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { query } from "../../src/infra/db";
import type { DomainError } from "../../src/infra/errors";
import { publishPending, type Envelope } from "../../src/infra/outbox";
import {
  confirmPayment, PAYMENT_CONFIRMED, setInvoiceReadPort, type ConfirmPaymentInput, type InvoiceFacts,
} from "../../src/payment/payment-confirmation";
import { test } from "../harness";

/**
 * Producer of `payment.confirmed` against PostgreSQL. The invoice owner is a test double
 * (no approved invoice read exists), the clock is supplied by the test and the broker is a
 * function: this proves the producer's transaction, not an operational integration.
 */
const invoices = new Map<string, InvoiceFacts>();
const NOW = Date.parse("2027-03-10T08:30:00.000Z");
const at = (ms: number) => () => new Date(ms);
const iso = (ms: number) => new Date(ms).toISOString();

function invoice(extra: Partial<InvoiceFacts> = {}): InvoiceFacts {
  const made: InvoiceFacts = {
    invoiceId: randomUUID(), allocationId: randomUUID(), liablePartyId: randomUUID(), amount: "600", currency: "IRR", status: "issued", ...extra,
  };
  invoices.set(made.invoiceId, made);
  return made;
}
const command = (invoiceId: string, extra: Partial<ConfirmPaymentInput> = {}): ConfirmPaymentInput => ({
  requestId: randomUUID(), invoiceId, paidAt: iso(NOW - 3_600_000), actorId: "operator-1", correlationId: "corr-1", ...extra,
});
async function fresh(): Promise<void> {
  await query("TRUNCATE payment_confirmation, outbox_message");
  invoices.clear();
  setInvoiceReadPort({ invoice: async (id) => invoices.get(id) ?? null });
}
const count = async (table: string) => Number((await query<{ n: string }>(`SELECT count(*)::text AS n FROM ${table}`))[0].n);
const code = (promise: Promise<unknown>) => promise.then(() => "ok", (e: DomainError) => e.code ?? String(e));
const outbox = () =>
  query<{ event_id: string; event_type: string; aggregate_id: string; schema_version: number; payload: Record<string, unknown>; headers: Record<string, unknown>; status: string }>(
    "SELECT event_id, event_type, aggregate_id, schema_version, payload, headers, status FROM outbox_message ORDER BY created_at, outbox_id",
  );

test("payment.confirmed v1: the confirmation and its event are one transaction, and the event repeats the stored row", async () => {
  await fresh();
  const inv = invoice({ amount: "600.00" });
  const cmd = command(inv.invoiceId, { justification: " bank statement line 12 " });
  const result = await confirmPayment(cmd, at(NOW));
  assert.equal(result.replayed, false);

  const rows = await query<Record<string, any>>("SELECT *, amount::text AS amount_text FROM payment_confirmation");
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.deepEqual(
    [row.payment_confirmation_id, row.invoice_id, row.allocation_id, row.liable_party_id, row.status, row.confirmed_by_actor_id, row.justification, row.currency, row.request_id, row.correlation_id],
    [result.paymentConfirmationId, inv.invoiceId, inv.allocationId, inv.liablePartyId, "succeeded", "operator-1", "bank statement line 12", "IRR", cmd.requestId, "corr-1"],
  );
  // Three independent times: the payment, the confirmation (service clock) and the insertion.
  assert.deepEqual([iso(row.paid_at.getTime()), iso(row.confirmed_at.getTime())], [cmd.paidAt, iso(NOW)]);
  assert.ok(row.created_at instanceof Date && row.created_at.getTime() !== row.confirmed_at.getTime());

  const events = await outbox();
  assert.equal(events.length, 1);
  const event = events[0];
  assert.deepEqual([event.event_type, event.aggregate_id, event.schema_version, event.status], [PAYMENT_CONFIRMED, inv.invoiceId, 1, "pending"]);
  assert.deepEqual(event.headers, { actor_id: "operator-1", anonymous_alias: null, correlation_id: "corr-1" });
  assert.deepEqual(event.payload, {
    payment_confirmation_id: result.paymentConfirmationId,
    invoice_id: inv.invoiceId,
    allocation_id: inv.allocationId,
    trading_party_id: inv.liablePartyId,
    amount: row.amount_text,
    currency: "IRR",
    paid_at: cmd.paidAt,
    confirmed_at: iso(NOW),
    fully_settled: true,
    causation_id: cmd.requestId,
  });
  assert.equal(event.payload.amount, "600.00");
});

test("authoritative state: without the invoice owner's answer nothing is confirmed and no event exists", async () => {
  await fresh();
  const inv = invoice();
  // Fail-closed default: no approved invoice read is installed.
  setInvoiceReadPort(null);
  assert.equal(await code(confirmPayment(command(inv.invoiceId), at(NOW))), "INVOICE_SOURCE_UNAVAILABLE");
  setInvoiceReadPort({ invoice: async (id) => invoices.get(id) ?? null });

  assert.equal(await code(confirmPayment(command(randomUUID()), at(NOW))), "NOT_FOUND");
  assert.equal(await code(confirmPayment(command(invoice({ currency: "USD" }).invoiceId), at(NOW))), "CURRENCY_NOT_ENABLED");
  for (const status of ["settled", "voided", "unknown"]) {
    assert.equal(await code(confirmPayment(command(invoice({ status }).invoiceId), at(NOW))), "INVOICE_NOT_CONFIRMABLE", status);
  }
  for (const amount of ["0", "-5", "6e2", ""]) {
    assert.equal(await code(confirmPayment(command(invoice({ amount }).invoiceId), at(NOW))), "INVOICE_AMOUNT_INVALID", amount);
  }
  // An owner that answers for another invoice is not believed.
  const other = invoice();
  setInvoiceReadPort({ invoice: async () => other });
  assert.equal(await code(confirmPayment(command(inv.invoiceId), at(NOW))), "INVOICE_SOURCE_UNAVAILABLE");

  assert.equal(await code(confirmPayment(command(inv.invoiceId, { actorId: " " }), at(NOW))), "VALIDATION_FAILED");
  assert.equal(await code(confirmPayment(command(inv.invoiceId, { requestId: "not-a-uuid" }), at(NOW))), "VALIDATION_FAILED");
  assert.deepEqual([await count("payment_confirmation"), await count("outbox_message")], [0, 0]);

  // Every open state of the invoice can be confirmed in full.
  setInvoiceReadPort({ invoice: async (id) => invoices.get(id) ?? null });
  for (const status of ["issued", "debt_posted", "partially_paid"]) {
    assert.equal((await confirmPayment(command(invoice({ status }).invoiceId), at(NOW))).replayed, false, status);
  }
  assert.deepEqual([await count("payment_confirmation"), await count("outbox_message")], [3, 3]);
});

test("duplicates: a repeated command is replayed, a second confirmation of an invoice is refused, concurrent commands confirm once", async () => {
  await fresh();
  const inv = invoice();
  const cmd = command(inv.invoiceId);
  const first = await confirmPayment(cmd, at(NOW));
  // The same command later, even after the invoice owner changed its answer: the first result, nothing written.
  invoices.set(inv.invoiceId, { ...inv, status: "settled" });
  const again = await confirmPayment(cmd, at(NOW + 60_000));
  assert.deepEqual([again.paymentConfirmationId, again.confirmedAt, again.replayed], [first.paymentConfirmationId, first.confirmedAt, true]);
  invoices.set(inv.invoiceId, inv);

  // The request identifier cannot be reused for something else.
  assert.equal(await code(confirmPayment({ ...cmd, invoiceId: invoice().invoiceId }, at(NOW))), "REQUEST_ID_REUSED");
  assert.equal(await code(confirmPayment({ ...cmd, paidAt: iso(NOW - 1) }, at(NOW))), "REQUEST_ID_REUSED");
  assert.equal(await code(confirmPayment({ ...cmd, actorId: "operator-2" }, at(NOW))), "REQUEST_ID_REUSED");
  // Another command for the confirmed invoice (Decision D-110).
  assert.equal(await code(confirmPayment(command(inv.invoiceId), at(NOW))), "INVOICE_ALREADY_CONFIRMED");
  assert.deepEqual([await count("payment_confirmation"), await count("outbox_message")], [1, 1]);

  // Ten different commands for one invoice at once: one confirmation, one event.
  const raced = invoice();
  const outcomes = await Promise.all(Array.from({ length: 10 }, () => code(confirmPayment(command(raced.invoiceId), at(NOW)))));
  assert.deepEqual([outcomes.filter((o) => o === "ok").length, outcomes.filter((o) => o === "INVOICE_ALREADY_CONFIRMED").length], [1, 9]);
  // The same command ten times at once: one confirmation, and every caller gets that one.
  const same = command(invoice().invoiceId);
  const results = await Promise.all(Array.from({ length: 10 }, () => confirmPayment(same, at(NOW))));
  assert.equal(new Set(results.map((r) => r.paymentConfirmationId)).size, 1);
  assert.equal(results.filter((r) => !r.replayed).length, 1);
  assert.deepEqual([await count("payment_confirmation"), await count("outbox_message")], [3, 3]);
});

test("rollback: when the event cannot be written the confirmation does not exist, and the command can be repeated", async () => {
  await fresh();
  const inv = invoice();
  const cmd = command(inv.invoiceId);
  await query("ALTER TABLE outbox_message ADD CONSTRAINT test_refuse_event CHECK (event_type <> 'payment.confirmed') NOT VALID");
  try {
    await assert.rejects(confirmPayment(cmd, at(NOW)), /test_refuse_event/);
    assert.deepEqual([await count("payment_confirmation"), await count("outbox_message")], [0, 0]);
  } finally {
    await query("ALTER TABLE outbox_message DROP CONSTRAINT test_refuse_event");
  }
  assert.equal((await confirmPayment(cmd, at(NOW))).replayed, false);
  assert.deepEqual([await count("payment_confirmation"), await count("outbox_message")], [1, 1]);
});

test("producer restart: an event that was not acknowledged is published again with the same identifier, in order", async () => {
  await fresh();
  const first = await confirmPayment(command(invoice().invoiceId), at(NOW));
  const second = await confirmPayment(command(invoice().invoiceId), at(NOW + 1000));
  const delivered: Envelope[] = [];

  // The broker is down: nothing is marked published.
  assert.equal(await publishPending(async () => { throw new Error("broker unavailable"); }), 0);
  assert.deepEqual((await outbox()).map((e) => e.status), ["pending", "pending"]);

  // The broker takes the first event, then the producer stops before the second.
  let calls = 0;
  assert.equal(await publishPending(async (envelope) => {
    if (++calls === 2) throw new Error("process stopped");
    delivered.push(envelope);
  }), 1);
  assert.deepEqual((await outbox()).map((e) => e.status), ["published", "pending"]);

  // After the restart only the unacknowledged event is sent; the published one is not repeated.
  assert.equal(await publishPending(async (envelope) => { delivered.push(envelope); }), 1);
  assert.equal(await publishPending(async (envelope) => { delivered.push(envelope); }), 0);
  assert.deepEqual(delivered.map((e) => e.payload.payment_confirmation_id), [first.paymentConfirmationId, second.paymentConfirmationId]);
  const stored = await outbox();
  assert.deepEqual(delivered.map((e) => [e.event_id, e.event_type, e.schema_version]), stored.map((e) => [e.event_id, PAYMENT_CONFIRMED, 1]));
  assert.equal(new Set(delivered.map((e) => e.event_id)).size, 2);
});

test("immutability: a stored confirmation cannot be changed or deleted", async () => {
  await fresh();
  await confirmPayment(command(invoice().invoiceId), at(NOW));
  await assert.rejects(query("UPDATE payment_confirmation SET amount = amount + 1"), /append-only/);
  await assert.rejects(query("UPDATE payment_confirmation SET status = 'rejected'"), /append-only/);
  await assert.rejects(query("DELETE FROM payment_confirmation"), /append-only/);
  assert.equal(await count("payment_confirmation"), 1);
});

test("payment time (PROPOSED rule): a payment later than the service clock is refused; the three times stay independent", async () => {
  await fresh();
  // One millisecond in the future, and a scheduled payment days ahead: neither is a completed payment.
  assert.equal(await code(confirmPayment(command(invoice().invoiceId, { paidAt: iso(NOW + 1) }), at(NOW))), "PAYMENT_DATED_IN_FUTURE");
  assert.equal(await code(confirmPayment(command(invoice().invoiceId, { paidAt: iso(NOW + 5 * 86_400_000) }), at(NOW))), "PAYMENT_DATED_IN_FUTURE");
  // A time without an offset is ambiguous and refused, never read as local time.
  assert.equal(await code(confirmPayment(command(invoice().invoiceId, { paidAt: "2027-03-10T08:00:00" }), at(NOW))), "VALIDATION_FAILED");
  assert.equal(await code(confirmPayment(command(invoice().invoiceId, { paidAt: "yesterday" }), at(NOW))), "VALIDATION_FAILED");
  assert.deepEqual([await count("payment_confirmation"), await count("outbox_message")], [0, 0]);

  // Exactly at the service clock is accepted. No tolerance is applied in either direction.
  const edge = invoice();
  await confirmPayment(command(edge.invoiceId, { paidAt: iso(NOW) }), at(NOW));
  // A Tehran wall-clock statement is stored as the same instant in UTC.
  const tehran = invoice();
  await confirmPayment(command(tehran.invoiceId, { paidAt: "2027-03-09T23:59:59.999+03:30" }), at(NOW));
  const rows = await query<{ invoice_id: string; paid_at: Date; confirmed_at: Date }>("SELECT invoice_id, paid_at, confirmed_at FROM payment_confirmation");
  const paid = (id: string) => rows.find((r) => r.invoice_id === id)!.paid_at.toISOString();
  assert.deepEqual([paid(edge.invoiceId), paid(tehran.invoiceId)], [iso(NOW), "2027-03-09T20:29:59.999Z"]);
  const events = await outbox();
  assert.deepEqual(events.map((e) => e.payload.paid_at).sort(), ["2027-03-09T20:29:59.999Z", iso(NOW)].sort());
  // The database refuses a payment after its confirmation even for a direct insert.
  await assert.rejects(
    query(
      `INSERT INTO payment_confirmation (payment_confirmation_id, invoice_id, status, confirmed_by_actor_id, confirmed_at, paid_at, request_id)
       VALUES ($1, $2, 'rejected', 'x', $3, $4, $5)`,
      [randomUUID(), randomUUID(), new Date(NOW), new Date(NOW + 1), randomUUID()],
    ),
    /payment_confirmation_paid_before_confirmed/,
  );
});
