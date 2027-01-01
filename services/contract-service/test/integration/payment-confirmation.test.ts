import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { getPool, query, withTransaction } from "../../src/infra/db";
import type { DomainError } from "../../src/infra/errors";
import { publishPending, type Envelope } from "../../src/infra/outbox";
import {
  confirmPayment, parseInstant, PAYMENT_CONFIRMATION_WITHDRAWN, PAYMENT_CONFIRMED, setInvoiceReadPort, withdrawPaymentConfirmation,
  type ConfirmPaymentInput, type InvoiceFacts, type WithdrawConfirmationInput,
} from "../../src/payment/payment-confirmation";
import { invoicePaymentState } from "../../src/payment/payment-records";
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
  // The payment tables refuse TRUNCATE (V4). Only the test database is emptied, by its superuser.
  await withTransaction(async (db) => {
    await db.query("SET LOCAL session_replication_role = replica");
    await db.query("TRUNCATE payment_confirmation_withdrawal, payment_confirmation, outbox_message");
  });
  invoices.clear();
  setInvoiceReadPort({ invoice: async (id) => invoices.get(id) ?? null });
}
const count = async (table: string) => Number((await query<{ n: string }>(`SELECT count(*)::text AS n FROM ${table}`))[0].n);
const code = (promise: Promise<unknown>) => promise.then(() => "ok", (e: DomainError) => e.code ?? String(e));
const outbox = () =>
  query<{ event_id: string; event_type: string; aggregate_id: string; schema_version: number; payload: Record<string, unknown>; headers: Record<string, unknown>; status: string }>(
    "SELECT event_id, event_type, aggregate_id, schema_version, payload, headers, status FROM outbox_message ORDER BY created_at, outbox_id",
  );

test("a repeat that loses the race: the same request recorded while the invoice is read is answered as its repeat, a changed statement as reuse, and a settled invoice without it is refused", async () => {
  await fresh();
  const plain = { invoice: async (id: string) => invoices.get(id) ?? null };
  /** The owner's read during which the same command is recorded by another call; it then answers what the owner would: settled. */
  const overtaken = (recorded: ConfirmPaymentInput) => {
    let first = true;
    setInvoiceReadPort({
      invoice: async (id) => {
        const facts = invoices.get(id) ?? null;
        if (!first || !facts) return facts;
        first = false;
        setInvoiceReadPort(plain);
        await confirmPayment(recorded, at(NOW));
        return { ...facts, status: "settled" };
      },
    });
  };
  try {
    // The same statement: the answer of the first, marked as a repeat, and nothing more is written.
    const a = invoice();
    const same = command(a.invoiceId, { evidenceReference: "E-1", justification: "line 12" });
    overtaken(same);
    const repeated = await confirmPayment(same, at(NOW));
    const [stored] = await query<{ payment_confirmation_id: string }>("SELECT payment_confirmation_id FROM payment_confirmation WHERE invoice_id = $1", [a.invoiceId]);
    assert.deepEqual([repeated.replayed, repeated.paymentConfirmationId, await count("payment_confirmation"), await count("outbox_message")], [true, stored.payment_confirmation_id, 1, 1]);

    // The same identifier with other evidence is another statement: it is not answered with the first result.
    const b = invoice();
    const recorded = command(b.invoiceId, { evidenceReference: "E-1" });
    overtaken(recorded);
    assert.equal(await code(confirmPayment({ ...recorded, evidenceReference: "E-2" }, at(NOW))), "REQUEST_ID_REUSED");
    assert.deepEqual([await count("payment_confirmation"), await count("outbox_message")], [2, 2]);

    // An invoice settled by another request stays a refusal.
    setInvoiceReadPort(plain);
    const c = invoice({ status: "settled" });
    assert.equal(await code(confirmPayment(command(c.invoiceId), at(NOW))), "INVOICE_NOT_CONFIRMABLE");
    assert.deepEqual([await count("payment_confirmation"), await count("outbox_message")], [2, 2]);
  } finally {
    setInvoiceReadPort(plain);
  }
});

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
  assert.equal(await code(confirmPayment({ ...cmd, evidenceReference: "another place" }, at(NOW))), "REQUEST_ID_REUSED");
  assert.equal(await code(confirmPayment({ ...cmd, justification: "another reason" }, at(NOW))), "REQUEST_ID_REUSED");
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

  // One identifier at once with two different statements: one is recorded, and the other caller is told that
  // its statement was not, whichever of the two arrived first. It is never answered with the other's result.
  const split = command(invoice().invoiceId, { evidenceReference: "E-1", justification: "first" });
  const variants = [split, { ...split, evidenceReference: "E-2" }, split, { ...split, justification: "second" }, split, { ...split, evidenceReference: "E-2" }];
  const mixed = await Promise.all(variants.map((v) => code(confirmPayment(v, at(NOW)))));
  const written = await query<{ evidence_reference: string; justification: string }>("SELECT evidence_reference, justification FROM payment_confirmation WHERE request_id = $1", [split.requestId]);
  assert.equal(written.length, 1);
  variants.forEach((v, i) => {
    const same = v.evidenceReference === written[0].evidence_reference && v.justification === written[0].justification;
    assert.equal(mixed[i], same ? "ok" : "REQUEST_ID_REUSED", `caller ${i}`);
  });
  assert.deepEqual([await count("payment_confirmation"), await count("outbox_message")], [4, 4]);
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

test("payment time D-174: a payment later than the service clock is refused; the three times stay independent", async () => {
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

const TEHRAN_MIDNIGHT = Date.parse("2027-03-11T00:00:00.000+03:30");
const paidOf = async (invoiceId: string) =>
  (await query<{ paid_at: Date; confirmed_at: Date; created_at: Date }>(
    "SELECT paid_at, confirmed_at, created_at FROM payment_confirmation WHERE invoice_id = $1 ORDER BY created_at DESC LIMIT 1", [invoiceId],
  ))[0];

test("D-174 accepted times: historical payments, a payment at the current instant, and a late confirmation of an earlier payment", async () => {
  await fresh();
  // One second, one day, thirty days and three years before the confirmation: all are completed payments.
  for (const ago of [1000, 86_400_000, 30 * 86_400_000, 3 * 365 * 86_400_000]) {
    const inv = invoice();
    const result = await confirmPayment(command(inv.invoiceId, { paidAt: iso(NOW - ago) }), at(NOW));
    const row = await paidOf(inv.invoiceId);
    // The payment keeps its own time; the confirmation is dated when it was made, not when the money moved.
    assert.deepEqual([iso(row.paid_at.getTime()), iso(row.confirmed_at.getTime()), result.confirmedAt], [iso(NOW - ago), iso(NOW), iso(NOW)], String(ago));
  }
  const current = invoice();
  await confirmPayment(command(current.invoiceId, { paidAt: iso(NOW) }), at(NOW));
  assert.equal(iso((await paidOf(current.invoiceId)).paid_at.getTime()), iso(NOW));
  assert.deepEqual([await count("payment_confirmation"), await count("outbox_message")], [5, 5]);
});

test("D-174 refused times: future payments, with no tolerance and no override for any operator or justification", async () => {
  await fresh();
  const future = [1, 1000, 60_000, 86_400_000, 365 * 86_400_000];
  for (const ahead of future) {
    assert.equal(await code(confirmPayment(command(invoice().invoiceId, { paidAt: iso(NOW + ahead) }), at(NOW))), "PAYMENT_DATED_IN_FUTURE", String(ahead));
  }
  // Administrative attempts: no actor and no wording changes the answer, and no input field switches the rule off.
  for (const extra of [
    { actorId: "super_admin" }, { actorId: "finance" }, { justification: "override: approved by the owner" },
    { allowFuture: true, override: true, force: true, skipValidation: true } as Partial<ConfirmPaymentInput>,
  ]) {
    assert.equal(await code(confirmPayment(command(invoice().invoiceId, { paidAt: iso(NOW + 1), ...extra }), at(NOW))), "PAYMENT_DATED_IN_FUTURE", JSON.stringify(extra));
  }
  // A scheduled payment becomes confirmable only when the service clock has reached it.
  const scheduled = invoice();
  const due = NOW + 2 * 86_400_000;
  const cmd = command(scheduled.invoiceId, { paidAt: iso(due) });
  assert.equal(await code(confirmPayment(cmd, at(NOW))), "PAYMENT_DATED_IN_FUTURE");
  assert.equal(await code(confirmPayment(cmd, at(due - 1))), "PAYMENT_DATED_IN_FUTURE");
  assert.deepEqual([await count("payment_confirmation"), await count("outbox_message")], [0, 0]);
  assert.equal((await confirmPayment(cmd, at(due))).replayed, false);
  assert.deepEqual([await count("payment_confirmation"), await count("outbox_message")], [1, 1]);
});

test("D-174 manipulated client clocks: the caller cannot state the confirmation time or the current time", async () => {
  await fresh();
  // A client whose clock runs a day ahead sends "its" present as the payment time and tries to state the other times too.
  const ahead = NOW + 86_400_000;
  const forged = { confirmedAt: iso(ahead), confirmed_at: iso(ahead), createdAt: iso(ahead), now: iso(ahead), clientTime: iso(ahead), serverTime: iso(ahead) };
  const refused = invoice();
  assert.equal(await code(confirmPayment({ ...command(refused.invoiceId, { paidAt: iso(ahead) }), ...forged } as ConfirmPaymentInput, at(NOW))), "PAYMENT_DATED_IN_FUTURE");
  // A client whose clock runs behind: a valid past payment, and its stated confirmation time is ignored.
  const behind = NOW - 5 * 86_400_000;
  const accepted = invoice();
  await confirmPayment({ ...command(accepted.invoiceId, { paidAt: iso(behind) }), ...forged, confirmedAt: iso(behind) } as ConfirmPaymentInput, at(NOW));
  const row = await paidOf(accepted.invoiceId);
  assert.deepEqual([iso(row.paid_at.getTime()), iso(row.confirmed_at.getTime())], [iso(behind), iso(NOW)]);
  const event = (await outbox())[0];
  assert.deepEqual([event.payload.paid_at, event.payload.confirmed_at], [iso(behind), iso(NOW)]);
  assert.deepEqual(Object.keys(event.payload).sort(), [
    "allocation_id", "amount", "causation_id", "confirmed_at", "currency", "fully_settled", "invoice_id", "paid_at", "payment_confirmation_id", "trading_party_id",
  ]);
});

test("D-174 time zones and Tehran midnight: the instant decides, never the wall-clock text; storage is UTC", async () => {
  await fresh();
  // The service clock is exactly Tehran midnight, 2027-03-11 00:00 (+03:30) = 2027-03-10T20:30:00Z.
  const accepted: Array<[string, string]> = [
    ["2027-03-10T23:59:59.999+03:30", "2027-03-10T20:29:59.999Z"], // the last millisecond of the previous Tehran day
    ["2027-03-11T00:00:00.000+03:30", "2027-03-10T20:30:00.000Z"], // midnight itself
    ["2027-03-10T20:30:00Z", "2027-03-10T20:30:00.000Z"], // the same instant in UTC
    ["2027-03-10T12:30:00-08:00", "2027-03-10T20:30:00.000Z"], // and on the previous local day elsewhere
    ["2027-03-11T05:30:00+09:00", "2027-03-10T20:30:00.000Z"], // a wall clock that already shows the next day
  ];
  for (const [stated, stored] of accepted) {
    const inv = invoice();
    await confirmPayment(command(inv.invoiceId, { paidAt: stated }), at(TEHRAN_MIDNIGHT));
    assert.equal((await paidOf(inv.invoiceId)).paid_at.toISOString(), stored, stated);
  }
  const refused = [
    "2027-03-11T00:00:00.001+03:30", // one millisecond into the new Tehran day
    "2027-03-10T20:30:00.001Z",
    "2027-03-10T23:59:59.999Z", // "yesterday" by its text in UTC, but later than the clock
    "2027-03-10T21:00:00+00:00",
    "2027-03-10T12:30:00.001-08:00",
  ];
  for (const stated of refused) {
    assert.equal(await code(confirmPayment(command(invoice().invoiceId, { paidAt: stated }), at(TEHRAN_MIDNIGHT))), "PAYMENT_DATED_IN_FUTURE", stated);
  }
  assert.equal(await count("payment_confirmation"), accepted.length);
  // The database holds instants: the session time zone does not change what was stored.
  const zones = await query<{ utc: string; tehran: string }>(
    `SELECT to_char(paid_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS') AS utc,
            to_char(paid_at AT TIME ZONE 'Asia/Tehran', 'YYYY-MM-DD"T"HH24:MI:SS.MS') AS tehran
       FROM payment_confirmation ORDER BY paid_at LIMIT 1`,
  );
  assert.deepEqual(zones[0], { utc: "2027-03-10T20:29:59.999", tehran: "2027-03-10T23:59:59.999" });
});

test("D-174 invalid payment times: anything that is not one ISO-8601 instant with an offset is refused, never guessed", async () => {
  await fresh();
  const invalid: unknown[] = [
    "", " ", "yesterday", "now", "2027-03-10", "2027-03-10T08:00:00", "2027-03-10 08:00:00Z", "2027-03-10T08:00Z", "10/03/2027 08:00",
    "1405-12-19T08:00:00+03:30x", "2027-02-30T08:00:00Z", "2027-13-01T08:00:00Z", "2027-03-10T24:00:00Z", "2027-03-10T08:60:00Z",
    "2027-03-10T08:00:00+25:00", "2027-03-10T08:00:00.1234Z", "+002027-03-10T08:00:00Z", 1804667400000, null, undefined, {}, ["2027-03-10T08:00:00Z"],
  ];
  for (const paidAt of invalid) {
    assert.equal(parseInstant(paidAt), null, JSON.stringify(paidAt));
    assert.equal(await code(confirmPayment({ ...command(invoice().invoiceId), paidAt: paidAt as string }, at(NOW))), "VALIDATION_FAILED", JSON.stringify(paidAt));
  }
  assert.deepEqual([await count("payment_confirmation"), await count("outbox_message")], [0, 0]);
  assert.equal(parseInstant("2027-03-10T08:00:00.5+03:30")!.toISOString(), "2027-03-10T04:30:00.500Z");
  assert.equal(parseInstant("2028-02-29T00:00:00Z")!.toISOString(), "2028-02-29T00:00:00.000Z");
});

const withdrawal = (paymentConfirmationId: string, extra: Partial<WithdrawConfirmationInput> = {}): WithdrawConfirmationInput => ({
  requestId: randomUUID(), paymentConfirmationId, reason: "confirmed against the wrong invoice", actorId: "super-admin-1", correlationId: "corr-w", ...extra,
});

test("correction D-175: a withdrawal is a new audited record; the confirmation and its evidence are never changed", async () => {
  await fresh();
  const inv = invoice({ amount: "600" });
  const confirmed = await confirmPayment(command(inv.invoiceId), at(NOW));
  const original = await query<Record<string, unknown>>("SELECT * FROM payment_confirmation");

  // A reason is required, and only an existing successful confirmation can be withdrawn.
  for (const reason of ["", "   ", undefined as unknown as string]) {
    assert.equal(await code(withdrawPaymentConfirmation(withdrawal(confirmed.paymentConfirmationId, { reason }), at(NOW + 1000))), "CORRECTION_REASON_REQUIRED");
  }
  assert.equal(await code(withdrawPaymentConfirmation(withdrawal(confirmed.paymentConfirmationId, { actorId: "" }), at(NOW + 1000))), "VALIDATION_FAILED");
  assert.equal(await code(withdrawPaymentConfirmation(withdrawal(randomUUID()), at(NOW + 1000))), "NOT_FOUND");
  assert.deepEqual([await count("payment_confirmation_withdrawal"), await count("outbox_message")], [0, 1]);

  const cmd = withdrawal(confirmed.paymentConfirmationId, { evidenceReference: " case-2027-014 " });
  const result = await withdrawPaymentConfirmation(cmd, at(NOW + 3_600_000));
  assert.equal(result.replayed, false);
  const rows = await query<Record<string, any>>("SELECT * FROM payment_confirmation_withdrawal");
  assert.equal(rows.length, 1);
  assert.deepEqual(
    [rows[0].withdrawal_id, rows[0].payment_confirmation_id, rows[0].invoice_id, rows[0].reason, rows[0].evidence_reference, rows[0].withdrawn_by_actor_id, iso(rows[0].withdrawn_at.getTime()), rows[0].request_id, rows[0].correlation_id],
    [result.withdrawalId, confirmed.paymentConfirmationId, inv.invoiceId, "confirmed against the wrong invoice", "case-2027-014", "super-admin-1", iso(NOW + 3_600_000), cmd.requestId, "corr-w"],
  );
  // The original confirmation is byte for byte what it was.
  assert.deepEqual(await query<Record<string, unknown>>("SELECT * FROM payment_confirmation"), original);

  const events = await outbox();
  assert.deepEqual(events.map((e) => e.event_type), [PAYMENT_CONFIRMED, PAYMENT_CONFIRMATION_WITHDRAWN]);
  assert.deepEqual([events[1].aggregate_id, events[1].schema_version, events[1].headers], [inv.invoiceId, 1, { actor_id: "super-admin-1", anonymous_alias: null, correlation_id: "corr-w" }]);
  // The event names the facts. It carries neither the reason nor any evidence.
  assert.deepEqual(events[1].payload, {
    withdrawal_id: result.withdrawalId, payment_confirmation_id: confirmed.paymentConfirmationId, invoice_id: inv.invoiceId,
    allocation_id: inv.allocationId, trading_party_id: inv.liablePartyId, amount: "600", currency: "IRR",
    withdrawn_at: iso(NOW + 3_600_000), causation_id: cmd.requestId,
  });

  // Neither record can be edited or removed.
  await assert.rejects(query("UPDATE payment_confirmation_withdrawal SET reason = 'other'"), /append-only/);
  await assert.rejects(query("DELETE FROM payment_confirmation_withdrawal"), /append-only/);
  await assert.rejects(query("TRUNCATE payment_confirmation_withdrawal, payment_confirmation"), /cannot be truncated/);
  await assert.rejects(query("DELETE FROM payment_confirmation"), /append-only|violates foreign key/);
});

test("correction D-175: duplicate and concurrent withdrawals happen once; a new confirmation is possible afterwards and only then", async () => {
  await fresh();
  const inv = invoice();
  const first = await confirmPayment(command(inv.invoiceId), at(NOW));
  const cmd = withdrawal(first.paymentConfirmationId);

  // Ten different withdrawal commands at once: one record, one event.
  const raced = await Promise.all(Array.from({ length: 10 }, () => code(withdrawPaymentConfirmation(withdrawal(first.paymentConfirmationId), at(NOW + 1000)))));
  assert.deepEqual([raced.filter((r) => r === "ok").length, raced.filter((r) => r === "CONFIRMATION_ALREADY_WITHDRAWN").length], [1, 9]);
  assert.equal(await code(withdrawPaymentConfirmation(cmd, at(NOW + 2000))), "CONFIRMATION_ALREADY_WITHDRAWN");
  assert.deepEqual([await count("payment_confirmation_withdrawal"), await count("outbox_message")], [1, 2]);

  // The same command repeated returns the first result; its identifier cannot carry another request.
  const second = await confirmPayment(command(inv.invoiceId, { paidAt: iso(NOW) }), at(NOW + 3000));
  assert.notEqual(second.paymentConfirmationId, first.paymentConfirmationId);
  const again = withdrawal(second.paymentConfirmationId);
  const done = await withdrawPaymentConfirmation(again, at(NOW + 4000));
  const repeated = await Promise.all(Array.from({ length: 5 }, () => withdrawPaymentConfirmation(again, at(NOW + 9000))));
  assert.deepEqual(repeated.map((r) => [r.withdrawalId, r.withdrawnAt, r.replayed]), Array.from({ length: 5 }, () => [done.withdrawalId, iso(NOW + 4000), true]));
  assert.equal(await code(withdrawPaymentConfirmation({ ...again, reason: "another reason" }, at(NOW + 9000))), "REQUEST_ID_REUSED");
  assert.equal(await code(withdrawPaymentConfirmation({ ...again, actorId: "someone-else" }, at(NOW + 9000))), "REQUEST_ID_REUSED");

  // While a confirmation is in force a second one is refused; after its withdrawal exactly one new one is accepted.
  const third = await confirmPayment(command(inv.invoiceId), at(NOW + 10_000));
  assert.equal(await code(confirmPayment(command(inv.invoiceId), at(NOW + 11_000))), "INVOICE_ALREADY_CONFIRMED");
  await withdrawPaymentConfirmation(withdrawal(third.paymentConfirmationId), at(NOW + 12_000));
  const reconfirm = await Promise.all(Array.from({ length: 8 }, () => code(confirmPayment(command(inv.invoiceId), at(NOW + 13_000)))));
  assert.deepEqual([reconfirm.filter((r) => r === "ok").length, reconfirm.filter((r) => r === "INVOICE_ALREADY_CONFIRMED").length], [1, 7]);

  // Complete history: four confirmations, three withdrawals, seven events, nothing removed.
  assert.deepEqual([await count("payment_confirmation"), await count("payment_confirmation_withdrawal"), await count("outbox_message")], [4, 3, 7]);
  const inForce = await query<{ n: string }>(
    `SELECT count(*)::text AS n FROM payment_confirmation c
      WHERE c.status = 'succeeded' AND NOT EXISTS (SELECT 1 FROM payment_confirmation_withdrawal w WHERE w.payment_confirmation_id = c.payment_confirmation_id)`,
  );
  assert.equal(inForce[0].n, "1");
});

test("correction D-175: when the event cannot be written the withdrawal does not exist", async () => {
  await fresh();
  const confirmed = await confirmPayment(command(invoice().invoiceId), at(NOW));
  const cmd = withdrawal(confirmed.paymentConfirmationId);
  await query("ALTER TABLE outbox_message ADD CONSTRAINT test_refuse_withdrawal CHECK (event_type <> 'payment.confirmation_withdrawn') NOT VALID");
  try {
    await assert.rejects(withdrawPaymentConfirmation(cmd, at(NOW + 1000)), /test_refuse_withdrawal/);
    assert.deepEqual([await count("payment_confirmation_withdrawal"), await count("outbox_message")], [0, 1]);
  } finally {
    await query("ALTER TABLE outbox_message DROP CONSTRAINT test_refuse_withdrawal");
  }
  assert.equal((await withdrawPaymentConfirmation(cmd, at(NOW + 1000))).replayed, false);
  assert.deepEqual([await count("payment_confirmation_withdrawal"), await count("outbox_message")], [1, 2]);
});

test("publisher switch: off unless the environment says exactly \"true\"; while it is off no broker connection is attempted", async () => {
  const { paymentPublisherEnabled } = await import("../../src/infra/financial-switches");
  const { startWorkers } = await import("../../src/workers");
  const saved = { sw: process.env.FINANCIAL_PAYMENT_PUBLISHER_ENABLED, url: process.env.RABBITMQ_URL };
  try {
    for (const value of [undefined, "", "TRUE", "1", "yes", " true"]) {
      if (value === undefined) delete process.env.FINANCIAL_PAYMENT_PUBLISHER_ENABLED; else process.env.FINANCIAL_PAYMENT_PUBLISHER_ENABLED = value;
      assert.equal(paymentPublisherEnabled(), false, `"${value}" must not switch the publisher on`);
    }
    // An address that cannot be reached: with the switch off it is never used, and stop returns at once.
    process.env.RABBITMQ_URL = "amqp://127.0.0.1:1";
    await startWorkers()();
    process.env.FINANCIAL_PAYMENT_PUBLISHER_ENABLED = "true";
    assert.equal(paymentPublisherEnabled(), true);
  } finally {
    for (const [name, value] of [["FINANCIAL_PAYMENT_PUBLISHER_ENABLED", saved.sw], ["RABBITMQ_URL", saved.url]] as const) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test("database outage: connections ended by the server, idle or inside a transaction, do not end the process, and the pool works afterwards", async () => {
  const rejections: unknown[] = [];
  const uncaught: unknown[] = [];
  const onRejection = (reason: unknown) => rejections.push(reason);
  const onUncaught = (err: unknown) => uncaught.push(err);
  process.on("unhandledRejection", onRejection);
  process.on("uncaughtException", onUncaught);
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const outside = new (require("pg").Client)({ connectionString: process.env.DATABASE_URL });
  await outside.connect();
  try {
    const others = "SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()";
    // 1. Connections that wait in the pool.
    await Promise.all([query("SELECT 1"), query("SELECT 1"), query("SELECT 1")]);
    await outside.query(`SELECT pg_terminate_backend(pid) FROM (${others}) a`);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal((await query<{ one: number }>("SELECT 1 AS one"))[0].one, 1);

    // 2. A connection inside a transaction: the helper still holds the client and asks it to roll back.
    let pid: number | null = null;
    const work = withTransaction(async (db) => {
      pid = (await db.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      await db.query("SELECT pg_sleep(20)");
    });
    for (let i = 0; i < 100 && pid === null; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.ok(pid, "the transaction is running");
    await outside.query("SELECT pg_terminate_backend($1)", [pid]);
    await assert.rejects(work);
    await new Promise((resolve) => setTimeout(resolve, 500));
    // The broken client did not go back to the pool: the next transaction works.
    assert.equal(await withTransaction(async (db) => (await db.query("SELECT 2 AS two")).rows[0].two), 2);
    assert.ok(getPool().totalCount >= 1);
    assert.deepEqual([rejections, uncaught], [[], []]);
  } finally {
    process.off("unhandledRejection", onRejection);
    process.off("uncaughtException", onUncaught);
    await outside.end().catch(() => undefined);
  }
});

test("D-362: where only test accounts may act, a payment is confirmed only for a party identity reports as a listed test account now", async () => {
  await fresh();
  const { setPartyTestStandingPort } = await import("../../src/infra/party-test-standing-port");
  const environment = process.env.HAMSU_APP_ENV;
  const asked: string[] = [];
  let answer: boolean | "down" = false;
  setPartyTestStandingPort({
    async isTestParty(partyId) {
      asked.push(partyId);
      if (answer === "down") throw new Error("identity is down");
      return answer;
    },
  });
  try {
    const inv = invoice();
    // Stage, an environment without a name and one with an unknown name: the same rule.
    for (const name of ["stage", undefined, "other"]) {
      if (name === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = name;
      answer = false;
      assert.equal(await code(confirmPayment(command(inv.invoiceId), at(NOW))), "SYNTHETIC_ACCOUNT_REQUIRED", String(name));
      answer = "down";
      assert.equal(await code(confirmPayment(command(inv.invoiceId), at(NOW))), "SYNTHETIC_STANDING_UNAVAILABLE", String(name));
    }
    assert.deepEqual([await count("payment_confirmation"), await count("outbox_message")], [0, 0]);
    // The party asked about is the liable party of the invoice owner's answer, never a value of the command.
    assert.deepEqual([...new Set(asked)], [inv.liablePartyId]);
    process.env.HAMSU_APP_ENV = "stage";
    answer = true;
    const cmd = command(inv.invoiceId);
    assert.equal(await code(confirmPayment(cmd, at(NOW))), "ok");
    // A repeat answers the first result and writes nothing, whatever the standing is by then.
    answer = false;
    assert.equal((await confirmPayment(cmd, at(NOW))).replayed, true);
    assert.deepEqual([await count("payment_confirmation"), await count("outbox_message")], [1, 1]);
    // Where the environment's own gates decide, nothing is asked.
    asked.length = 0;
    process.env.HAMSU_APP_ENV = "development";
    assert.equal(await code(confirmPayment(command(invoice().invoiceId), at(NOW))), "ok");
    assert.equal(asked.length, 0);
  } finally {
    setPartyTestStandingPort(null);
    if (environment === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = environment;
  }
});

test("D-362: where only test accounts may act, a confirmation is withdrawn only for a party identity reports as a listed test account now", async () => {
  await fresh();
  const { setPartyTestStandingPort } = await import("../../src/infra/party-test-standing-port");
  const environment = process.env.HAMSU_APP_ENV;
  const asked: string[] = [];
  let answer: boolean | "down" = true;
  setPartyTestStandingPort({
    async isTestParty(partyId) {
      asked.push(partyId);
      if (answer === "down") throw new Error("identity is down");
      return answer;
    },
  });
  try {
    process.env.HAMSU_APP_ENV = "stage";
    const inv = invoice();
    const confirmed = await confirmPayment(command(inv.invoiceId), at(NOW));
    const before = [await count("payment_confirmation_withdrawal"), await count("outbox_message")];
    asked.length = 0;
    const cmd = withdrawal(confirmed.paymentConfirmationId);
    for (const name of ["stage", undefined, "other"]) {
      if (name === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = name;
      answer = false;
      assert.equal(await code(withdrawPaymentConfirmation(cmd, at(NOW + 1000))), "SYNTHETIC_ACCOUNT_REQUIRED", String(name));
      answer = "down";
      assert.equal(await code(withdrawPaymentConfirmation(cmd, at(NOW + 1000))), "SYNTHETIC_STANDING_UNAVAILABLE", String(name));
    }
    assert.deepEqual([await count("payment_confirmation_withdrawal"), await count("outbox_message")], before);
    // The party asked about is the one stored with the confirmation.
    assert.deepEqual([...new Set(asked)], [inv.liablePartyId]);
    process.env.HAMSU_APP_ENV = "stage";
    answer = true;
    assert.equal((await withdrawPaymentConfirmation(cmd, at(NOW + 1000))).replayed, false);
    // A repeat answers the first result, whatever the standing is by then.
    answer = false;
    assert.equal((await withdrawPaymentConfirmation(cmd, at(NOW + 2000))).replayed, true);
    assert.equal(await count("payment_confirmation_withdrawal"), before[0] + 1);
  } finally {
    setPartyTestStandingPort(null);
    if (environment === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = environment;
  }
});

test("payment state of one invoice (step 15): the record here and the invoice at its owner are compared, nothing is changed, and nothing is consistent without the owner's answer", async () => {
  await fresh();
  const inv = invoice();
  const state = async () => (await invoicePaymentState(inv.invoiceId)).state;
  const stored = invoices.get(inv.invoiceId)!;
  // Nothing confirmed.
  assert.deepEqual(await invoicePaymentState(inv.invoiceId), {
    invoiceId: inv.invoiceId, invoice: { number: null, status: "issued", amount: "600", currency: "IRR", syntheticTest: false, dueAt: null }, confirmations: [], confirmationInForce: false, state: "consistent",
  });
  Object.assign(stored, { invoiceNumber: "INV-1405-000007", syntheticTest: true, dueAt: "2027-03-13T08:30:00.000Z" });
  assert.deepEqual((await invoicePaymentState(inv.invoiceId)).invoice, { number: "INV-1405-000007", status: "issued", amount: "600", currency: "IRR", syntheticTest: true, dueAt: "2027-03-13T08:30:00.000Z" });
  stored.status = "settled";
  assert.equal(await state(), "settled_without_confirmation");
  stored.status = "issued";

  // Confirmed here; the owner has not applied it yet, then has.
  const confirmed = await confirmPayment(command(inv.invoiceId), at(NOW));
  const before = [await count("payment_confirmation"), await count("payment_confirmation_withdrawal"), await count("outbox_message")];
  const open = await invoicePaymentState(inv.invoiceId);
  assert.deepEqual([open.state, open.confirmationInForce, open.confirmations.length], ["confirmation_not_applied", true, 1]);
  assert.deepEqual(open.confirmations[0], {
    position: 1, paidAt: iso(NOW - 3_600_000), confirmedAt: iso(NOW), amount: open.confirmations[0].amount, currency: "IRR", eventPublished: false,
    withdrawnAt: null, withdrawalEventPublished: null,
  });
  await query("UPDATE outbox_message SET status = 'published' WHERE event_type = 'payment.confirmed'");
  assert.equal((await invoicePaymentState(inv.invoiceId)).confirmations[0].eventPublished, true);
  stored.status = "settled";
  assert.equal(await state(), "consistent");

  // Withdrawn here; the owner still states it as settled, then follows.
  await withdrawPaymentConfirmation(withdrawal(confirmed.paymentConfirmationId), at(NOW + 1000));
  const withdrawn = await invoicePaymentState(inv.invoiceId);
  assert.deepEqual([withdrawn.state, withdrawn.confirmationInForce, withdrawn.confirmations[0].withdrawnAt, withdrawn.confirmations[0].withdrawalEventPublished],
    ["withdrawal_not_applied", false, iso(NOW + 1000), false]);
  stored.status = "issued";
  assert.equal(await state(), "consistent");
  // A second confirmation is the second position.
  await confirmPayment(command(inv.invoiceId), at(NOW + 5000));
  const again = await invoicePaymentState(inv.invoiceId);
  assert.deepEqual([again.state, again.confirmations.map((c) => [c.position, c.withdrawnAt !== null])], ["confirmation_not_applied", [[1, true], [2, false]]]);
  // Settled at the owner with a withdrawn confirmation before the one in force: the owner does not say which one
  // settled it, so it is not answered as consistent. A voided invoice with a confirmation in force has its own answer.
  stored.status = "settled";
  assert.equal(await state(), "settled_unverified_after_withdrawal");
  stored.status = "voided";
  assert.equal(await state(), "confirmation_on_voided_invoice");
  stored.status = "issued";

  // Nothing confidential and no identifier of a record is part of the answer (D-179).
  const text = JSON.stringify(again);
  for (const secret of [confirmed.paymentConfirmationId, "operator-1", "corr-1", inv.liablePartyId, inv.allocationId]) assert.equal(text.includes(secret), false, secret);
  assert.equal(/reason|evidence|justification|actor|operator|requestId|request_id/i.test(text), false);
  // The read wrote nothing.
  const outboxBefore = await count("outbox_message");
  await invoicePaymentState(inv.invoiceId);
  assert.deepEqual([await count("payment_confirmation"), await count("payment_confirmation_withdrawal"), await count("outbox_message")], [before[0] + 1, before[1] + 1, outboxBefore]);

  // An invoice the owner does not know, and an owner that cannot be read.
  assert.equal(await code(invoicePaymentState(randomUUID())), "NOT_FOUND");
  assert.equal(await code(invoicePaymentState("not-an-id")), "VALIDATION_FAILED");
  setInvoiceReadPort({ invoice: async () => { throw new Error("the owner is down"); } });
  await assert.rejects(invoicePaymentState(inv.invoiceId), /the owner is down/);
  setInvoiceReadPort(null);
  assert.equal(await code(invoicePaymentState(inv.invoiceId)), "INVOICE_SOURCE_UNAVAILABLE");
  setInvoiceReadPort({ invoice: async (id) => invoices.get(id) ?? null });
});
