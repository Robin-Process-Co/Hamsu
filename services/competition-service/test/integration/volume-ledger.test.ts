import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import {
  ALLOCATION_RESUME_JOB, END_JOB, runAllocationResume, runCompetitionEnd,
} from "../../src/competition/closure";
import { confirmAsWinner, confirmSetAsOrganizer, establishAll } from "./helpers";
import { getMyInvoice, listMyInvoices } from "../../src/competition/invoice-reads";
import { eventHandlers, heldPaymentEvents, PAYMENT_EVENT_KEYS } from "../../src/competition/events";
import { reconcilePaymentRecords, setPaymentRecordSource } from "../../src/competition/payment-reconciliation";
// The producer itself, from its own package: the test below runs both services against their own databases.
import * as contractAmqp from "../../../contract-service/src/infra/amqp";
import * as contractDb from "../../../contract-service/src/infra/db";
import { confirmPayment, setInvoiceReadPort, withdrawPaymentConfirmation } from "../../../contract-service/src/payment/payment-confirmation";
import { commandOutcome, listPaymentRecords, resendPaymentEvents } from "../../../contract-service/src/payment/payment-records";
import { publishPending } from "../../../contract-service/src/infra/outbox";
import { publishOnce } from "../../../contract-service/src/workers";
import { submitOffer } from "../../src/competition/offers";
import {
  executeHistoricalImport, historyComplete, onPaymentConfirmationWithdrawn, onPaymentConfirmed, planHistoricalImport, reconcileLedger,
  ConfirmationAheadOfClockError, recordConfirmationWithdrawal, recordPaymentConfirmation, type ConfirmationWithdrawalInput,
} from "../../src/competition/volume-ledger";
import { planIdentityMapping, type PartyResolution } from "../../src/competition/identity-mapping-plan";
import { keepConsumer } from "@hamsu/shared";
import { createPublisher, startConsumer } from "../../src/infra/amqp";
import { getPool, query, withTransaction } from "../../src/infra/db";
import { DomainError } from "../../src/infra/errors";
import type { Actor } from "../../src/infra/identity";
import { test } from "../harness";
import { actor, at, count, DEFAULT_CONFIG, events, feeConditions, lease, offerBody, publish, resetDb, setConfig } from "./helpers";

/**
 * Financial acceptance of the settled-volume ledger (Decisions D-166 to D-170).
 * Every amount below is produced by a real competition: offer, end, confirmation,
 * finalization and payment confirmation. Only the clock is supplied by the test.
 */
process.env.ALLOCATION_HOLD_RETRY_SECONDS = "60";
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
/** An instant given as Tehran wall-clock time (UTC+03:30 on every date used here). */
const tehran = (date: string, time = "12:00:00.000") => Date.parse(`${date}T${time}+03:30`);

/** The four tiers of D-170 at one millionth of their size, so real competitions reach every bound. */
const SCHEDULE = [
  { upTo: "100000", percent: "1.0" },
  { upTo: "500000", percent: "0.8" },
  { upTo: "1000000", percent: "0.6" },
  { upTo: null, percent: "0.4" },
];
const tiered = (extra: Record<string, unknown> = {}) =>
  feeConditions({ tariffModel: "tiered", fixedPercent: null, tieredWindowDays: 30, tieredSchedule: SCHEDULE, ...extra });

type InvoiceRow = {
  invoice_id: string; liable_side: string; liable_party_id: string; rate: string; fee: string; basis: string;
  tariff_model: string; tier_determination_id: string | null; status: string; allocation_id: string;
};
/** Organizer's invoice first, then the winning participant's; of one allocation when it is named. */
const invoicesOf = (opportunityId: string, allocationId: string | null = null) =>
  query<InvoiceRow>(
    `SELECT invoice_id, liable_side, liable_party_id, fee_rate_percent::text AS rate, fee_amount_irr::text AS fee,
            fee_basis_amount::text AS basis, tariff_model, tier_determination_id, status, allocation_id
       FROM invoice WHERE opportunity_id = $1 AND ($2::uuid IS NULL OR allocation_id = $2) ORDER BY liable_side`,
    [opportunityId, allocationId],
  );
const holdOf = async (opportunityId: string) =>
  (await query<{ h: string | null }>("SELECT finalization_hold_reason AS h FROM competition_opportunity WHERE opportunity_id = $1", [opportunityId]))[0].h;

type Entry = {
  entry_id: string; trading_party_id: string; side: string; entry_type: string; amount: string; qualified_at: Date;
  recorded_at: Date; closed_allocated_at: Date; settled_at: Date; reverses_entry_id: string | null; invoice_id: string;
  payment_confirmation_id: string; source: Record<string, any>;
};
const entries = (partyId?: string) =>
  query<Entry>(
    `SELECT entry_id, trading_party_id, side, entry_type, amount_irr::text AS amount, qualified_at, recorded_at,
            closed_allocated_at, settled_at, reverses_entry_id, invoice_id, payment_confirmation_id, source
       FROM party_volume_entry WHERE ($1::uuid IS NULL OR trading_party_id = $1) ORDER BY entry_seq`,
    [partyId ?? null],
  );
const determinationOf = async (id: string | null) =>
  (await query<{ volume: string; tier_index: number; rate: string; counted: string[]; tehran_date: string; window_start: Date; window_end: Date; window_days: number }>(
    `SELECT volume_irr::text AS volume, tier_index, fee_rate_percent::text AS rate, counted_entry_ids AS counted,
            tehran_date::text, window_start, window_end, window_days
       FROM party_tier_determination WHERE determination_id = $1`,
    [id],
  ))[0];

/**
 * One competition with one winner, run to its end at `endMs`. The allocation amount is
 * `amount` IRR: a quantity of amount / 2 at a unit price of 2.
 */
async function runToEnd(o: { organizer: string; bidder: Actor; amount: number; endMs: number; fee?: Record<string, unknown>; extra?: Record<string, unknown> }): Promise<string> {
  const start = o.endMs - HOUR;
  const { opportunityId } = await publish({
    organizer_party_id: o.organizer, base_price: "1", price_step: "1", qcap: "100000000", qmin: "1", quantity_step: "1",
    start_time: iso(start), end_time: iso(o.endMs), fee_conditions: o.fee ?? feeConditions(), ...(o.extra ?? {}),
  });
  const offer = await submitOffer(o.bidder, offerBody(opportunityId, "2", String(o.amount / 2)), at(start + 60_000));
  assert.equal((offer.body as { status?: string }).status, "accepted", JSON.stringify(offer.body));
  await runCompetitionEnd(await lease(END_JOB, opportunityId), "w1", at(o.endMs));
  return opportunityId;
}
const allocationOf = async (opportunityId: string) =>
  (await query<{ allocation_id: string }>("SELECT allocation_id FROM allocation WHERE opportunity_id = $1", [opportunityId]))[0].allocation_id;

/**
 * Decision D-326: an invoice exists only from the establishment of its allocation, and a competition with one
 * allocation is `Closed, allocated` at that same instant. For an issued invoice in a competition that is still
 * open, a second winner takes part who has not confirmed yet: the allocation of `bidder` is established and
 * invoiced at `establishedMs`, and `finish` has the other winner confirm, which closes the competition.
 */
async function establishedWhileOpen(o: { organizer: string; bidder: Actor; amount: number; endMs: number; establishedMs: number }) {
  const start = o.endMs - HOUR;
  const second = actor();
  const { opportunityId } = await publish({
    organizer_party_id: o.organizer, base_price: "1", price_step: "1", qcap: "100000000", qmin: "1", quantity_step: "1",
    start_time: iso(start), end_time: iso(o.endMs), fee_conditions: feeConditions(),
  });
  for (const [who, quantity, ms] of [[o.bidder, o.amount / 2, start + 60_000], [second, 1, start + 120_000]] as const) {
    const offer = await submitOffer(who, offerBody(opportunityId, "2", String(quantity)), at(ms));
    assert.equal((offer.body as { status?: string }).status, "accepted", JSON.stringify(offer.body));
  }
  await runCompetitionEnd(await lease(END_JOB, opportunityId), "w1", at(o.endMs));
  const rows = await query<{ allocation_id: string; participant_party_id: string }>("SELECT allocation_id, participant_party_id FROM allocation WHERE opportunity_id = $1", [opportunityId]);
  assert.equal(rows.length, 2);
  const allocationId = rows.find((r) => r.participant_party_id === o.bidder.partyId)!.allocation_id;
  const waiting = rows.find((r) => r.participant_party_id === second.partyId)!.allocation_id;
  await confirmAsWinner(o.bidder, opportunityId, allocationId, o.establishedMs - 1000);
  await confirmSetAsOrganizer(opportunityId, o.establishedMs);
  const invoices = await invoicesOf(opportunityId);
  assert.deepEqual(invoices.map((i) => i.allocation_id), [allocationId, allocationId]);
  const finish = async (ms: number): Promise<void> => { await confirmAsWinner(second, opportunityId, waiting, ms); };
  return { opportunityId, allocationId, invoices, finish };
}

/** Both sides confirm the one allocation: it is established and invoiced at `closeMs` (D-326), and the competition becomes `Closed, allocated` then. */
async function close(opportunityId: string, bidder: Actor, closeMs: number): Promise<void> {
  const allocationId = await allocationOf(opportunityId);
  await confirmAsWinner(bidder, opportunityId, allocationId, closeMs - 1000);
  await confirmSetAsOrganizer(opportunityId, closeMs);
}
const settle = (invoiceId: string, confirmedMs: number, recordedMs = confirmedMs, confirmationId = `pc-${invoiceId}`) =>
  recordPaymentConfirmation(
    { invoiceId, paymentConfirmationId: confirmationId, confirmedAt: iso(confirmedMs), fullySettled: true, eventId: randomUUID() },
    at(recordedMs),
  );

/** A Fixed-tariff allocation of `amount`, closed one hour before `whenMs` and settled for both parties at `whenMs`. */
async function settledDeal(organizer: string, bidder: Actor, amount: number, whenMs: number) {
  const opportunityId = await runToEnd({ organizer, bidder, amount, endMs: whenMs - 2 * HOUR });
  await close(opportunityId, bidder, whenMs - HOUR);
  const invoices = await invoicesOf(opportunityId);
  for (const invoice of invoices) assert.equal((await settle(invoice.invoice_id, whenMs)).outcome, "credited");
  return { opportunityId, organizerInvoice: invoices[0], participantInvoice: invoices[1] };
}

/**
 * A competition bound to the Tiered model that ends, and therefore allocates, at `endMs`. The tier is
 * determined at the allocation; the invoices that carry it are issued when both sides confirm, which
 * they do at once here (D-326). A held competition has no allocation and no invoice.
 */
async function tieredAllocation(organizer: string, bidder: Actor, endMs: number, fee: Record<string, unknown> = tiered(), extra: Record<string, unknown> = {}) {
  const opportunityId = await runToEnd({ organizer, bidder, amount: 1000, endMs, fee, extra });
  if ((await count("allocation WHERE opportunity_id = $1", [opportunityId])) > 0) await establishAll(opportunityId, endMs);
  const [organizerInvoice, participantInvoice] = await invoicesOf(opportunityId);
  return { opportunityId, hold: await holdOf(opportunityId), organizerInvoice, participantInvoice };
}

/** The approved path that marks the history complete: a dry run, then the import of exactly that report. */
async function approveHistory(ms: number, exclude: string[] = []) {
  const plan = await planHistoricalImport(getPool(), exclude);
  return executeHistoricalImport({ approvedReportSha256: plan.reportSha256, approvalReference: "TEST-OWNER-APPROVAL-1", excludeOpportunityIds: exclude }, at(ms));
}
/**
 * Test fixture only. The service has no code that records this prerequisite: it stands for the
 * identity owner's confirmation that one trading party has one party id, which does not exist yet.
 */
const confirmIdentityForTest = () =>
  query(
    `INSERT INTO volume_ledger_milestone (milestone, report_sha256, approval_reference, detail)
     VALUES ('trading_party_identity_confirmed', 'test-fixture', 'TEST-FIXTURE-NOT-AN-APPROVAL', '{"fixture": true}'::jsonb)`,
  );
async function fresh(historyApprovedAt: number | null = tehran("2027-01-02"), identityConfirmed = true): Promise<void> {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  if (identityConfirmed) await confirmIdentityForTest();
  if (historyApprovedAt !== null) assert.equal((await approveHistory(historyApprovedAt)).historyComplete, true);
}
const paymentEvent = (payload: Record<string, unknown>) => ({
  event_id: randomUUID(), event_type: "payment.confirmed", timestamp: new Date().toISOString(),
  aggregate_id: typeof payload.invoice_id === "string" ? payload.invoice_id : randomUUID(),
  actor_id: "system", anonymous_alias: null, correlation_id: null, schema_version: 1, payload,
});
const code = (promise: Promise<unknown>) => promise.then(() => "ok", (e: DomainError) => e.code ?? String(e));

/** `payment.confirmation_withdrawn` as contract-service states it, applied at `recordedMs`. No producer runs here. */
const withdraw = (paymentConfirmationId: string, invoiceId: string, ms: number, extra: Partial<ConfirmationWithdrawalInput> = {}, recordedMs = ms) =>
  recordConfirmationWithdrawal(
    {
      withdrawalId: randomUUID(), paymentConfirmationId, invoiceId, withdrawnAt: iso(ms), actorId: "super-admin-1",
      eventId: randomUUID(), correlationId: "req-1", causationId: randomUUID(), ...extra,
    },
    at(recordedMs),
  );
type InvoiceState = { status: string; settled_at: Date | null; fee: string; rate: string; basis: string; currency: string; tariff_model: string; tier_determination_id: string | null; tariff_config_version_id: string };
const stateOf = async (invoiceId: string) =>
  (await query<InvoiceState>(
    `SELECT status, settled_at, fee_amount_irr::text AS fee, fee_rate_percent::text AS rate, fee_basis_amount::text AS basis, currency,
            tariff_model, tier_determination_id, tariff_config_version_id FROM invoice WHERE invoice_id = $1`,
    [invoiceId],
  ))[0];
const settledAt = async (invoiceId: string) => {
  const s = await stateOf(invoiceId);
  return [s.status, s.settled_at ? iso(s.settled_at.getTime()) : null];
};
const transitionsOf = (invoiceId: string) =>
  query<{ previous_status: string; resulting_status: string; cause: string; payment_confirmation_id: string; valid: string[]; correction_id: string | null; previous_settled_at: Date | null; resulting_settled_at: Date | null }>(
    `SELECT previous_status, resulting_status, cause, payment_confirmation_id, valid_confirmation_ids AS valid, correction_id,
            previous_settled_at, resulting_settled_at
       FROM invoice_status_transition WHERE invoice_id = $1 ORDER BY transition_seq`,
    [invoiceId],
  );

test("ledger D-167: a party is credited only when the competition is Closed, allocated and its own invoice is fully settled, in either order", async () => {
  await fresh();
  const organizer = randomUUID();
  const bidder = actor();
  const end = tehran("2027-03-05", "10:00:00.000");
  const open = await establishedWhileOpen({ organizer, bidder, amount: 60_000, endMs: end, establishedMs: end + HOUR / 2 });
  const opportunityId = open.opportunityId;
  const [organizerInvoice, participantInvoice] = open.invoices;

  // Settlement before the competition is Closed, allocated: recorded, but it is not volume yet.
  assert.equal((await settle(participantInvoice.invoice_id, end + HOUR)).outcome, "recorded");
  assert.equal(await count("party_volume_entry"), 0);
  // A partial payment is not a settlement: nothing is recorded for it at all.
  await onPaymentConfirmed(paymentEvent({ invoice_id: organizerInvoice.invoice_id, payment_confirmation_id: "pc-partial", confirmed_at: iso(end + HOUR), fully_settled: false }));
  await onPaymentConfirmed(paymentEvent({ invoice_id: organizerInvoice.invoice_id, payment_confirmation_id: "pc-partial", confirmed_at: iso(end + HOUR) }));
  assert.equal(await count("invoice_settlement"), 1);
  assert.equal((await invoicesOf(opportunityId))[0].status, "issued");

  // Closed, allocated: the participant qualifies at the closing instant, the later of the two.
  await open.finish(end + 3 * HOUR);
  let ledger = await entries();
  assert.equal(ledger.length, 1);
  assert.deepEqual(
    [ledger[0].trading_party_id, ledger[0].side, ledger[0].entry_type, ledger[0].amount, iso(ledger[0].settled_at.getTime()), iso(ledger[0].closed_allocated_at.getTime()), iso(ledger[0].qualified_at.getTime())],
    [bidder.partyId, "winning_participant", "credit", "60000", iso(end + HOUR), iso(end + 3 * HOUR), iso(end + 3 * HOUR)],
  );
  // The organizer's invoice is still unpaid: the two liable parties qualify independently.
  assert.equal((await entries(organizer)).length, 0);

  // Settlement after final allocation: the organizer qualifies at its own settlement time.
  assert.equal((await settle(organizerInvoice.invoice_id, end + 5 * HOUR)).outcome, "credited");
  ledger = await entries(organizer);
  assert.deepEqual(
    [ledger.length, ledger[0].side, ledger[0].amount, iso(ledger[0].qualified_at.getTime())],
    [1, "organizer", "60000", iso(end + 5 * HOUR)],
  );
  assert.deepEqual((await invoicesOf(opportunityId, open.allocationId)).map((i) => i.status), ["settled", "settled"]);
  assert.equal((await events("fee.volume_credited")).length, 2);
  // Evidence links the row to its sources.
  assert.equal(ledger[0].source.paymentConfirmationId, `pc-${organizerInvoice.invoice_id}`);
  assert.equal(ledger[0].invoice_id, organizerInvoice.invoice_id);
});

test("ledger: duplicate, conflicting and premature payment events never write a second credit", async () => {
  await fresh();
  const bidder = actor();
  const when = tehran("2027-03-05", "10:00:00.000");
  const opportunityId = await runToEnd({ organizer: randomUUID(), bidder, amount: 60_000, endMs: when - 2 * HOUR });
  await close(opportunityId, bidder, when - HOUR);
  const [organizerInvoice, participantInvoice] = await invoicesOf(opportunityId);

  assert.equal((await settle(organizerInvoice.invoice_id, when)).outcome, "credited");
  // The same event again, also much later.
  assert.equal((await settle(organizerInvoice.invoice_id, when)).outcome, "duplicate");
  assert.equal((await settle(organizerInvoice.invoice_id, when, when + 48 * HOUR)).outcome, "duplicate");
  // A second confirmation of a settled invoice (D-110 allows one in force): reported, kept as a record, and it
  // changes no status and credits nothing while the first one stands.
  assert.equal((await settle(organizerInvoice.invoice_id, when + HOUR, when + HOUR, "pc-second")).outcome, "kept_second_confirmation");
  assert.equal((await settle(organizerInvoice.invoice_id, when + HOUR, when + 2 * HOUR, "pc-second")).outcome, "duplicate");
  assert.deepEqual(await settledAt(organizerInvoice.invoice_id), ["settled", iso(when)]);
  assert.deepEqual((await reconcileLedger(getPool())).invoicesWithSeveralConfirmations, [organizerInvoice.invoice_id]);
  // A confirmation id that already belongs to another invoice.
  assert.equal((await settle(participantInvoice.invoice_id, when, when, `pc-${organizerInvoice.invoice_id}`)).outcome, "conflict");
  assert.equal(await count("invoice_settlement"), 2);
  assert.equal(await count("party_volume_entry"), 1);
  assert.equal((await events("fee.settlement_conflict")).filter((e) => e.reason === "confirmation_recorded_for_another_invoice").length, 1);
  assert.equal((await invoicesOf(opportunityId))[1].status, "issued");

  // An event that arrives before its invoice exists is retried, not dropped.
  await assert.rejects(settle(randomUUID(), when), /not known yet/);
  // A full settlement without its confirmation identity or time is not accepted.
  await assert.rejects(onPaymentConfirmed(paymentEvent({ invoice_id: participantInvoice.invoice_id, fully_settled: true })), /required/);
  await assert.rejects(
    onPaymentConfirmed(paymentEvent({ invoice_id: participantInvoice.invoice_id, payment_confirmation_id: "pc-x", confirmed_at: "yesterday", fully_settled: true })),
    /not a time/,
  );
  assert.equal(await count("party_volume_entry"), 1);
});

test("ledger: concurrent settlement events, and a settlement racing the closing transaction, credit exactly once", async () => {
  await fresh();
  const bidder = actor();
  const when = tehran("2027-03-05", "10:00:00.000");
  const first = await runToEnd({ organizer: randomUUID(), bidder, amount: 60_000, endMs: when - 2 * HOUR });
  await close(first, bidder, when - HOUR);
  const [organizerInvoice, participantInvoice] = await invoicesOf(first);
  const outcomes = await Promise.all([
    ...Array.from({ length: 6 }, () => settle(organizerInvoice.invoice_id, when)),
    ...Array.from({ length: 6 }, () => settle(participantInvoice.invoice_id, when)),
  ]);
  assert.deepEqual(outcomes.map((o) => o.outcome).sort(), [...Array(2).fill("credited"), ...Array(10).fill("duplicate")]);
  assert.equal(await count("invoice_settlement"), 2);
  assert.equal(await count("party_volume_entry"), 2);

  // Both invoices are confirmed while the competition is being closed.
  const racing = await establishedWhileOpen({ organizer: randomUUID(), bidder, amount: 40_000, endMs: when + HOUR, establishedMs: when + 2 * HOUR });
  const second = racing.opportunityId;
  const invoices = racing.invoices;
  const results = await Promise.all([
    racing.finish(when + 3 * HOUR).then(() => true),
    settle(invoices[0].invoice_id, when + 3 * HOUR),
    settle(invoices[1].invoice_id, when + 3 * HOUR),
  ]);
  assert.equal(results[0], true);
  assert.equal(await count(`party_volume_entry WHERE opportunity_id = '${second}'`), 2);
  assert.equal(await count("party_volume_entry"), 4);

  // Two allocations of one party at the same instant share one determination.
  const party = actor();
  const [a, b] = await Promise.all([
    tieredAllocation(randomUUID(), party, tehran("2027-03-07", "09:00:00.000")),
    tieredAllocation(randomUUID(), actor(party.partyId), tehran("2027-03-07", "09:00:00.000")),
  ]);
  assert.ok(a.participantInvoice.tier_determination_id);
  assert.equal(a.participantInvoice.tier_determination_id, b.participantInvoice.tier_determination_id);
  assert.equal(await count(`party_tier_determination WHERE trading_party_id = '${party.partyId}'`), 1);
});

test("tiers D-167, D-170: one trading party's volume across organizer and participant roles and several representatives; every bound exactly", async () => {
  await fresh();
  const party = randomUUID();
  const representatives = [actor(party), actor(party)];
  assert.notEqual(representatives[0].accountId, representatives[1].accountId);

  // 40,000 won through one representative, 30,000 through another, 30,000 organized by the party itself: 100,000.
  await settledDeal(randomUUID(), representatives[0], 40_000, tehran("2027-03-10", "09:00:00.000"));
  await settledDeal(randomUUID(), representatives[1], 30_000, tehran("2027-03-10", "10:00:00.000"));
  await settledDeal(party, actor(), 30_000, tehran("2027-03-10", "11:00:00.000"));
  assert.deepEqual((await entries(party)).map((e) => [e.side, e.amount]), [["winning_participant", "40000"], ["winning_participant", "30000"], ["organizer", "30000"]]);

  // Exactly on the first bound: still the first tier. The organizer of this competition has a real zero volume.
  const organizer = randomUUID();
  const onBound = await tieredAllocation(organizer, representatives[0], tehran("2027-03-11", "09:00:00.000"));
  assert.equal(onBound.hold, null);
  assert.deepEqual([onBound.participantInvoice.tariff_model, onBound.participantInvoice.rate, onBound.participantInvoice.fee], ["tiered", "1", "10"]);
  const evidence = await determinationOf(onBound.participantInvoice.tier_determination_id);
  assert.deepEqual([evidence.volume, evidence.tier_index, evidence.rate, evidence.tehran_date, evidence.window_days, evidence.counted.length], ["100000", 0, "1", "2027-03-11", 30, 3]);
  assert.deepEqual([iso(evidence.window_start.getTime()), iso(evidence.window_end.getTime())], [iso(tehran("2027-02-09", "00:00:00.000")), iso(tehran("2027-03-11", "00:00:00.000"))]);
  const zero = await determinationOf(onBound.organizerInvoice.tier_determination_id);
  assert.deepEqual([zero.volume, zero.tier_index, onBound.organizerInvoice.rate, zero.counted.length], ["0", 0, "1", 0]);

  // Each further amount is settled on one day and decides the tier of the next day.
  let total = 100_000;
  const steps: Array<[string, number, string, string, number, string]> = [
    ["2027-03-11", 2, "2027-03-12", "0.8", 1, "8"], // 100,002: just above the first bound
    ["2027-03-12", 399_998, "2027-03-13", "0.8", 1, "8"], // 500,000: exactly on the second bound
    ["2027-03-13", 2, "2027-03-14", "0.6", 2, "6"], // 500,002
    ["2027-03-14", 499_998, "2027-03-15", "0.6", 2, "6"], // 1,000,000: exactly on the third bound
    ["2027-03-15", 2, "2027-03-16", "0.4", 3, "4"], // 1,000,002: the open last tier
  ];
  for (const [day, amount, nextDay, rate, tier, fee] of steps) {
    // Alternate the role in which the party earns the volume.
    if (tier % 2 === 1) await settledDeal(party, actor(), amount, tehran(day, "15:00:00.000"));
    else await settledDeal(randomUUID(), representatives[tier % 3 === 0 ? 0 : 1], amount, tehran(day, "15:00:00.000"));
    total += amount;
    // The party is the organizer here; its counterparty is a party without volume.
    const next = await tieredAllocation(party, actor(), tehran(nextDay, "09:00:00.000"));
    const determined = await determinationOf(next.organizerInvoice.tier_determination_id);
    assert.deepEqual([determined.volume, determined.tier_index, next.organizerInvoice.rate, next.organizerInvoice.fee], [String(total), tier, rate, fee], nextDay);
    // The two liable parties of one allocation are rated independently, on the same fee basis.
    assert.deepEqual([next.participantInvoice.rate, next.participantInvoice.fee, next.participantInvoice.basis], ["1", "10", next.organizerInvoice.basis], nextDay);
  }
});

test("window D-166: Tehran midnight to the millisecond, one immutable tier per day, entry and expiry of volume, configurable length", async () => {
  await fresh();
  const party = actor();
  // A qualifies in the last millisecond of 10 March, B in the first millisecond of 11 March.
  await settledDeal(randomUUID(), party, 200_000, tehran("2027-03-10", "23:59:59.999"));
  await settledDeal(randomUUID(), party, 400_000, tehran("2027-03-11", "00:00:00.000"));
  const allocateAt = (date: string, time: string, fee?: Record<string, unknown>) => tieredAllocation(randomUUID(), party, tehran(date, time), fee);
  const volumeOf = async (result: Awaited<ReturnType<typeof allocateAt>>) => (await determinationOf(result.participantInvoice.tier_determination_id)).volume;

  const firstInstant = await allocateAt("2027-03-11", "00:00:00.000");
  assert.deepEqual([await volumeOf(firstInstant), firstInstant.participantInvoice.rate], ["200000", "0.8"]); // today's B is not counted
  const lastInstant = await allocateAt("2027-03-11", "23:59:59.999");
  assert.equal(lastInstant.participantInvoice.tier_determination_id, firstInstant.participantInvoice.tier_determination_id);
  assert.equal(lastInstant.participantInvoice.rate, "0.8");
  assert.equal(await count(`party_tier_determination WHERE trading_party_id = '${party.partyId}'`), 1);

  const nextDay = await allocateAt("2027-03-12", "00:00:00.000");
  assert.deepEqual([await volumeOf(nextDay), nextDay.participantInvoice.rate], ["600000", "0.6"]);

  // A is counted for the thirty days 11 March to 9 April, B for 12 March to 10 April.
  const lastDayOfA = await allocateAt("2027-04-09", "23:59:59.999");
  assert.deepEqual([await volumeOf(lastDayOfA), lastDayOfA.participantInvoice.rate], ["600000", "0.6"]);
  const afterA = await allocateAt("2027-04-10", "00:00:00.000");
  assert.deepEqual([await volumeOf(afterA), afterA.participantInvoice.rate], ["400000", "0.8"]); // B qualified on the window's first instant: inside
  const afterB = await allocateAt("2027-04-11", "00:00:00.000");
  assert.deepEqual([await volumeOf(afterB), afterB.participantInvoice.rate], ["0", "1"]);

  // An opportunity bound to a 60-day window under another configuration version sees both again, the same day.
  const longWindow = await allocateAt("2027-04-11", "09:00:00.000", tiered({ tieredWindowDays: 60, configVersionId: "0c0c0c0c-0c0c-4c0c-8c0c-0c0c0c0c0c0c" }));
  const longEvidence = await determinationOf(longWindow.participantInvoice.tier_determination_id);
  assert.deepEqual([longEvidence.volume, longEvidence.window_days, longWindow.participantInvoice.rate], ["600000", 60, "0.6"]);
  // The earlier invoices of the day keep their own determination.
  assert.equal((await invoicesOf(afterB.opportunityId))[1].rate, "1");
});

test("late events D-166: a confirmation processed late counts from the next Tehran day and never changes a determined day", async () => {
  await fresh();
  const party = actor();
  const first = await runToEnd({ organizer: randomUUID(), bidder: party, amount: 200_000, endMs: tehran("2027-03-08", "09:00:00.000") });
  await close(first, party, tehran("2027-03-08", "10:00:00.000"));
  // Confirmed on 8 March, processed on 11 March after midnight.
  assert.equal((await settle((await invoicesOf(first))[1].invoice_id, tehran("2027-03-08", "12:00:00.000"), tehran("2027-03-11", "05:00:00.000"))).outcome, "credited");
  const [late] = await entries(party.partyId);
  assert.deepEqual([iso(late.qualified_at.getTime()), iso(late.recorded_at.getTime())], [iso(tehran("2027-03-08", "12:00:00.000")), iso(tehran("2027-03-11", "05:00:00.000"))]);

  const sameDay = await tieredAllocation(randomUUID(), party, tehran("2027-03-11", "09:00:00.000"));
  assert.deepEqual([(await determinationOf(sameDay.participantInvoice.tier_determination_id)).volume, sameDay.participantInvoice.rate], ["0", "1"]);
  const nextDay = await tieredAllocation(randomUUID(), party, tehran("2027-03-12", "09:00:00.000"));
  assert.deepEqual([(await determinationOf(nextDay.participantInvoice.tier_determination_id)).volume, nextDay.participantInvoice.rate], ["200000", "0.8"]);

  // A write that was in flight across midnight: its clock says 12 March, but 13 March was already determined without it.
  const second = await runToEnd({ organizer: randomUUID(), bidder: party, amount: 400_000, endMs: tehran("2027-03-12", "10:00:00.000") });
  await close(second, party, tehran("2027-03-12", "11:00:00.000"));
  const determined = await tieredAllocation(randomUUID(), party, tehran("2027-03-13", "00:00:05.000"));
  const before = await determinationOf(determined.participantInvoice.tier_determination_id);
  assert.equal(before.volume, "200000");
  await settle((await invoicesOf(second))[1].invoice_id, tehran("2027-03-12", "23:59:59.900"), tehran("2027-03-12", "23:59:59.950"));
  const inFlight = (await entries(party.partyId))[1];
  // Recorded after the determination that could not see it, so the stored evidence stays complete.
  assert.equal(iso(inFlight.recorded_at.getTime()), iso(tehran("2027-03-13", "00:00:05.000")));
  const laterThatDay = await tieredAllocation(randomUUID(), party, tehran("2027-03-13", "18:00:00.000"));
  assert.equal(laterThatDay.participantInvoice.tier_determination_id, determined.participantInvoice.tier_determination_id);
  assert.deepEqual(await determinationOf(determined.participantInvoice.tier_determination_id), before);
  const dayAfter = await tieredAllocation(randomUUID(), party, tehran("2027-03-14", "09:00:00.000"));
  assert.deepEqual([(await determinationOf(dayAfter.participantInvoice.tier_determination_id)).volume, dayAfter.participantInvoice.rate], ["600000", "0.6"]);

  // Reconciliation names both rows as counted late; it changes nothing.
  const report = await reconcileLedger(getPool());
  assert.deepEqual(report.lateEntries.map((l) => l.entryId), [late.entry_id, inFlight.entry_id]);
  assert.deepEqual([report.missingCredits.length, report.settledWithoutConfirmation.length, report.historyComplete, report.timeZone], [0, 0, true, "Asia/Tehran"]);
});

test("withdrawal D-175, D-177: the event appends a reversal, is applied once, and changes only future days", async () => {
  await fresh();
  const party = actor();
  const deal = await settledDeal(randomUUID(), party, 200_000, tehran("2027-03-10", "10:00:00.000"));
  const [credit] = await entries(party.partyId);
  const rated = await tieredAllocation(randomUUID(), party, tehran("2027-03-11", "09:00:00.000"));
  assert.equal(rated.participantInvoice.rate, "0.8");
  const evidenceBefore = await determinationOf(rated.participantInvoice.tier_determination_id);

  const withdrawnAt = tehran("2027-03-11", "12:00:00.000");
  const input = { withdrawalId: randomUUID(), eventId: randomUUID(), causationId: randomUUID() };
  const result = await withdraw(credit.payment_confirmation_id, deal.participantInvoice.invoice_id, withdrawnAt - 5000, input, withdrawnAt);
  assert.equal(result.outcome, "reversed");
  const ledger = await entries(party.partyId);
  assert.deepEqual(ledger.map((e) => [e.entry_type, e.amount, e.reverses_entry_id]), [["credit", "200000", null], ["reversal", "-200000", credit.entry_id]]);
  assert.equal(ledger[1].entry_id, result.reversalEntryId);
  assert.equal(iso(ledger[1].qualified_at.getTime()), iso(credit.qualified_at.getTime())); // it counts wherever its credit counts
  // What this service keeps: the identifiers, the operator, both clocks and the state it found. Reason and evidence stay in PG-contract.
  const [record] = await query<Record<string, any>>("SELECT * FROM volume_correction WHERE correction_id = $1", [result.correctionId]);
  assert.deepEqual(
    [record.withdrawal_id, record.payment_confirmation_id, record.invoice_id, record.actor_id, iso(record.withdrawn_at.getTime()), iso(record.created_at.getTime()),
      record.confirmation_known, record.source_event_id, record.correlation_id, record.causation_id],
    [input.withdrawalId, credit.payment_confirmation_id, deal.participantInvoice.invoice_id, "super-admin-1", iso(withdrawnAt - 5000), iso(withdrawnAt),
      true, input.eventId, "req-1", input.causationId],
  );
  assert.deepEqual(
    [record.before_state.invoiceStatus, record.before_state.ledgerEntryId, record.before_state.creditedAmountIrr, record.before_state.tradingPartyId],
    ["settled", credit.entry_id, "200000", party.partyId],
  );
  assert.deepEqual(Object.keys(record).sort(), [
    "actor_id", "before_state", "causation_id", "confirmation_known", "correction_id", "correlation_id", "created_at", "invoice_id",
    "payment_confirmation_id", "source_event_id", "withdrawal_id", "withdrawn_at",
  ]);
  const announced = await events("fee.payment_confirmation_withdrawn");
  assert.equal(announced.length, 1);

  // The day that was already determined keeps its tier, and the invoice issued from it is untouched.
  const sameDay = await tieredAllocation(randomUUID(), party, tehran("2027-03-11", "15:00:00.000"));
  assert.equal(sameDay.participantInvoice.tier_determination_id, rated.participantInvoice.tier_determination_id);
  assert.deepEqual(await determinationOf(rated.participantInvoice.tier_determination_id), evidenceBefore);
  assert.deepEqual((await invoicesOf(rated.opportunityId))[1], rated.participantInvoice);
  // From the next day the withdrawn volume no longer counts; the evidence lists the credit and its reversal.
  const nextDay = await tieredAllocation(randomUUID(), party, tehran("2027-03-12", "09:00:00.000"));
  const after = await determinationOf(nextDay.participantInvoice.tier_determination_id);
  assert.deepEqual([after.volume, nextDay.participantInvoice.rate, after.counted], ["0", "1", [credit.entry_id, result.reversalEntryId]]);

  // Redelivery of the same withdrawal, also much later: the first result, nothing written.
  for (const later of [HOUR, 48 * HOUR]) {
    const replay = await withdraw(credit.payment_confirmation_id, deal.participantInvoice.invoice_id, withdrawnAt - 5000, input, withdrawnAt + later);
    assert.deepEqual([replay.outcome, replay.correctionId, replay.reversalEntryId], ["duplicate", result.correctionId, result.reversalEntryId]);
  }
  // A second, different withdrawal of the same confirmation, and a withdrawal id that names something else: refused and reported.
  assert.equal((await withdraw(credit.payment_confirmation_id, deal.participantInvoice.invoice_id, withdrawnAt + HOUR)).outcome, "conflict");
  assert.equal((await withdraw(`pc-${deal.organizerInvoice.invoice_id}`, deal.organizerInvoice.invoice_id, withdrawnAt + HOUR, { withdrawalId: input.withdrawalId })).outcome, "conflict");
  assert.deepEqual([await count("volume_correction"), await count("party_volume_entry WHERE entry_type = 'reversal'"), (await events("fee.settlement_conflict")).length], [1, 1, 2]);

  // An event that disagrees with the invoice it names changes nothing.
  const organizerConfirmation = `pc-${deal.organizerInvoice.invoice_id}`;
  for (const wrong of [
    { tradingPartyId: randomUUID() }, { allocationId: randomUUID() }, { currency: "USD" }, { amountIrr: "1" },
  ]) {
    assert.equal((await withdraw(organizerConfirmation, deal.organizerInvoice.invoice_id, withdrawnAt + HOUR, wrong)).outcome, "conflict", JSON.stringify(wrong));
  }
  assert.equal((await withdraw(credit.payment_confirmation_id, deal.organizerInvoice.invoice_id, withdrawnAt + HOUR, { withdrawalId: randomUUID() })).outcome, "conflict");
  // None of them moved the organizer's invoice.
  assert.equal((await settledAt(deal.organizerInvoice.invoice_id))[0], "settled");
  // An event for an invoice that does not exist yet is retried, never dropped; a malformed one is not accepted.
  await assert.rejects(withdraw("pc-x", randomUUID(), withdrawnAt), /not known yet/);
  await assert.rejects(withdraw("pc-x", deal.organizerInvoice.invoice_id, withdrawnAt, { withdrawalId: "" }), /withdrawal_id/);
  await assert.rejects(withdraw("pc-x", deal.organizerInvoice.invoice_id, withdrawnAt, { actorId: " " }), /actor_id/);
  await assert.rejects(withdraw("pc-x", deal.organizerInvoice.invoice_id, withdrawnAt, { withdrawnAt: "yesterday" }), /not a time/);
  assert.deepEqual([await count("volume_correction"), await count("party_volume_entry")], [1, 3]);

  // After the withdrawal a new authorized confirmation of the same invoice counts again, once.
  assert.equal((await settle(deal.participantInvoice.invoice_id, tehran("2027-03-12", "12:00:00.000"), tehran("2027-03-12", "12:00:00.000"), "pc-replacement")).outcome, "credited");
  const restored = await tieredAllocation(randomUUID(), party, tehran("2027-03-13", "09:00:00.000"));
  assert.deepEqual([(await determinationOf(restored.participantInvoice.tier_determination_id)).volume, restored.participantInvoice.rate], ["200000", "0.8"]);
  // The withdrawn confirmation delivered again after the reconfirmation restores nothing and adds nothing.
  assert.equal((await settle(deal.participantInvoice.invoice_id, tehran("2027-03-10", "10:00:00.000"), tehran("2027-03-13", "10:00:00.000"))).outcome, "duplicate");
  assert.deepEqual((await entries(party.partyId)).map((e) => [e.entry_type, e.amount, e.payment_confirmation_id]), [
    ["credit", "200000", credit.payment_confirmation_id], ["reversal", "-200000", credit.payment_confirmation_id], ["credit", "200000", "pc-replacement"],
  ]);

  // Nothing in the ledger can be edited or deleted, by anyone.
  for (const statement of [
    "UPDATE party_volume_entry SET amount_irr = 1", "DELETE FROM party_volume_entry",
    "UPDATE volume_correction SET actor_id = 'x'", "DELETE FROM volume_correction",
    "UPDATE invoice_settlement SET confirmed_at = clock_timestamp()", "DELETE FROM invoice_settlement",
    "UPDATE invoice_status_transition SET resulting_status = 'settled'", "DELETE FROM invoice_status_transition",
    "UPDATE party_tier_determination SET fee_rate_percent = 0", "DELETE FROM party_tier_determination",
    "UPDATE volume_ledger_milestone SET approval_reference = 'x'", "DELETE FROM volume_ledger_milestone",
  ]) {
    await assert.rejects(query(statement), /append-only/, statement);
  }
});

test("withdrawal D-175: outside the current window, and before any credit, past determinations and invoices stay as issued", async () => {
  await fresh();
  const party = actor();
  const old = await settledDeal(randomUUID(), party, 200_000, tehran("2027-01-05", "10:00:00.000"));
  const [credit] = await entries(party.partyId);
  const historical = await tieredAllocation(randomUUID(), party, tehran("2027-01-20", "09:00:00.000"));
  assert.equal(historical.participantInvoice.rate, "0.8");
  const evidence = await determinationOf(historical.participantInvoice.tier_determination_id);

  // Withdrawn two months later, long after the credit left every window.
  const result = await withdraw(credit.payment_confirmation_id, old.participantInvoice.invoice_id, tehran("2027-03-11", "12:00:00.000"));
  assert.ok(result.reversalEntryId);
  assert.deepEqual(await determinationOf(historical.participantInvoice.tier_determination_id), evidence);
  assert.deepEqual((await invoicesOf(historical.opportunityId))[1], historical.participantInvoice);
  const current = await tieredAllocation(randomUUID(), party, tehran("2027-03-12", "09:00:00.000"));
  const now = await determinationOf(current.participantInvoice.tier_determination_id);
  assert.deepEqual([now.volume, now.counted, current.participantInvoice.rate], ["0", [], "1"]);

  // A confirmation withdrawn before the competition closed produced no credit and never produces one.
  const pending = actor();
  const open = await establishedWhileOpen({ organizer: randomUUID(), bidder: pending, amount: 80_000, endMs: tehran("2027-03-12", "10:00:00.000"), establishedMs: tehran("2027-03-12", "10:30:00.000") });
  const invoice = open.invoices[1];
  assert.equal((await settle(invoice.invoice_id, tehran("2027-03-12", "11:00:00.000"))).outcome, "recorded");
  const early = await withdraw(`pc-${invoice.invoice_id}`, invoice.invoice_id, tehran("2027-03-12", "12:00:00.000"));
  assert.deepEqual([early.outcome, early.reversalEntryId], ["withdrawn", null]);
  assert.deepEqual(await settledAt(invoice.invoice_id), ["issued", null]);
  await open.finish(tehran("2027-03-12", "13:00:00.000"));
  assert.equal((await entries(pending.partyId)).length, 0);
});

test("invoice D-177: the settlement status is recomputed from the confirmations that still stand; amounts, fees, allocations and competitions are untouched", async () => {
  await fresh();
  const party = actor();
  const when = tehran("2027-03-10", "10:00:00.000");
  const deal = await settledDeal(randomUUID(), party, 200_000, when);
  const invoiceId = deal.participantInvoice.invoice_id;
  const fixed = async () => {
    const s = await stateOf(invoiceId);
    return [s.fee, s.rate, s.basis, s.currency, s.tariff_model, s.tier_determination_id, s.tariff_config_version_id];
  };
  const marketState = () => query(
    `SELECT a.status AS allocation_status, a.accepted_quantity::text AS quantity, a.unit_price::text AS price, co.outcome, co.closed_allocated_at
       FROM allocation a JOIN competition_opportunity co ON co.opportunity_id = a.opportunity_id WHERE a.opportunity_id = $1`,
    [deal.opportunityId],
  );
  const amounts = await fixed();
  const market = await marketState();
  assert.deepEqual(await settledAt(invoiceId), ["settled", iso(when)]);

  // I4: the only confirmation is withdrawn. No debt was posted for this invoice, so it is `issued` again; `settled_at` is cleared.
  const first = await withdraw(`pc-${invoiceId}`, invoiceId, when + HOUR);
  assert.deepEqual(await settledAt(invoiceId), ["issued", null]);
  // The other liable party's invoice is a separate fact.
  assert.deepEqual(await settledAt(deal.organizerInvoice.invoice_id), ["settled", iso(when)]);

  // I5: a new confirmation with a new identifier settles it again, dated by that confirmation, and is credited once.
  assert.equal((await settle(invoiceId, when + 3 * HOUR, when + 3 * HOUR, "pc-second")).outcome, "credited");
  assert.deepEqual(await settledAt(invoiceId), ["settled", iso(when + 3 * HOUR)]);
  // I6 (another confirmation while one stands is kept, reported and moves no status) is asserted in the settlement
  // test and in "reconfirmation out of order"; here it would stay in force after the next withdrawal.

  // Debt posted for the invoice (D-017; fixture, no code posts it yet): after a withdrawal the invoice is `debt_posted`, the unpaid
  // status of the approved lifecycle, derived from the invoice's own facts.
  await query("UPDATE invoice SET debt_posted_at = $2 WHERE invoice_id = $1", [invoiceId, iso(when - HOUR)]);
  const second = await withdraw("pc-second", invoiceId, when + 5 * HOUR);
  assert.deepEqual(await settledAt(invoiceId), ["debt_posted", null]);
  assert.equal((await settle(invoiceId, when + 6 * HOUR, when + 6 * HOUR, "pc-fourth")).outcome, "credited");
  assert.deepEqual(await settledAt(invoiceId), ["settled", iso(when + 6 * HOUR)]);

  // Every change is in the append-only history, with its cause and the confirmations that stood.
  assert.deepEqual(
    (await transitionsOf(invoiceId)).map((x) => [x.previous_status, x.resulting_status, x.cause, x.payment_confirmation_id, x.valid, x.correction_id]),
    [
      ["issued", "settled", "payment_confirmed", `pc-${invoiceId}`, [`pc-${invoiceId}`], null],
      ["settled", "issued", "confirmation_withdrawn", `pc-${invoiceId}`, [], first.correctionId],
      ["issued", "settled", "payment_confirmed", "pc-second", ["pc-second"], null],
      ["settled", "debt_posted", "confirmation_withdrawn", "pc-second", [], second.correctionId],
      ["debt_posted", "settled", "payment_confirmed", "pc-fourth", ["pc-fourth"], null],
    ],
  );
  // The announcement states whether the fee is outstanding (D-017, D-032): the debt owner applies its existing rules.
  assert.deepEqual(
    (await events("fee.invoice_settlement_changed", invoiceId)).map((e) => [e.resulting_status, e.fee_outstanding, e.trading_party_id, e.synthetic_test]),
    [["settled", false], ["issued", true], ["settled", false], ["debt_posted", true], ["settled", false]].map((x) => [...x, party.partyId, false]),
  );
  // Three confirmations and two withdrawals are all still there; nothing was overwritten.
  assert.deepEqual(
    [await count("invoice_settlement WHERE invoice_id = $1", [invoiceId]), await count("volume_correction WHERE invoice_id = $1", [invoiceId])], [3, 2]);
  assert.deepEqual(
    (await entries(party.partyId)).map((e) => [e.entry_type, e.amount, e.payment_confirmation_id]),
    [
      ["credit", "200000", `pc-${invoiceId}`], ["reversal", "-200000", `pc-${invoiceId}`],
      ["credit", "200000", "pc-second"], ["reversal", "-200000", "pc-second"], ["credit", "200000", "pc-fourth"],
    ],
  );
  // No invoice amount, rate, basis or tariff evidence moved, and no allocation or competition was reopened, cancelled or changed.
  assert.deepEqual(await fixed(), amounts);
  assert.deepEqual(await marketState(), market);
  assert.equal(await count("invoice WHERE opportunity_id = $1", [deal.opportunityId]), 2);

  // A partial-payment label is not written by any code and is not settlement: a withdrawal for such an invoice leaves it as it is.
  const other = await establishedWhileOpen({ organizer: randomUUID(), bidder: party, amount: 50_000, endMs: when + 10 * HOUR, establishedMs: when + 11 * HOUR });
  const labelled = other.invoices[1].invoice_id;
  await query("UPDATE invoice SET status = 'partially_paid' WHERE invoice_id = $1", [labelled]);
  assert.equal((await withdraw("pc-never-seen", labelled, when + 12 * HOUR)).outcome, "recorded_before_confirmation");
  assert.deepEqual(await settledAt(labelled), ["partially_paid", null]);
  await onPaymentConfirmed(paymentEvent({ invoice_id: labelled, payment_confirmation_id: "pc-part", confirmed_at: iso(when), fully_settled: false }));
  assert.deepEqual([await settledAt(labelled), await count("invoice_settlement WHERE invoice_id = $1", [labelled])], [["partially_paid", null], 0]);
  // I7: a voided invoice is never settled and never changed.
  await query("UPDATE invoice SET status = 'voided' WHERE invoice_id = $1", [labelled]);
  assert.equal((await settle(labelled, when + 13 * HOUR, when + 13 * HOUR, "pc-void")).outcome, "conflict");
  assert.equal((await events("fee.settlement_conflict")).filter((e) => e.reason === "invoice_voided").length, 1);
  assert.deepEqual([await settledAt(labelled), (await transitionsOf(labelled)).length], [["voided", null], 0]);
});

test("event order D-177 (I8): a withdrawal that arrives before its confirmation is kept, and the late confirmation never settles or credits", async () => {
  await fresh();
  const party = actor();
  const when = tehran("2027-03-10", "10:00:00.000");
  const opportunityId = await runToEnd({ organizer: randomUUID(), bidder: party, amount: 60_000, endMs: when - 2 * HOUR });
  await close(opportunityId, party, when - HOUR);
  const invoiceId = (await invoicesOf(opportunityId))[1].invoice_id;

  // The withdrawal overtakes its confirmation.
  const early = await withdraw("pc-late", invoiceId, when + HOUR);
  assert.deepEqual([early.outcome, early.reversalEntryId], ["recorded_before_confirmation", null]);
  assert.deepEqual([await settledAt(invoiceId), await count("volume_correction"), (await transitionsOf(invoiceId)).length], [["issued", null], 1, 0]);
  assert.equal((await query<{ k: boolean }>("SELECT confirmation_known AS k FROM volume_correction"))[0].k, false);
  let report = await reconcileLedger(getPool());
  assert.deepEqual(report.withdrawalsWithoutConfirmation.map((w) => [w.paymentConfirmationId, w.invoiceId, w.correctionId]), [["pc-late", invoiceId, early.correctionId]]);

  // The confirmation arrives afterwards, then again, then again after a long delay: kept once as evidence, nothing else.
  assert.equal((await settle(invoiceId, when, when + 2 * HOUR, "pc-late")).outcome, "withdrawn_before_arrival");
  assert.equal((await settle(invoiceId, when, when + 3 * HOUR, "pc-late")).outcome, "duplicate");
  assert.equal((await settle(invoiceId, when, when + 30 * 24 * HOUR, "pc-late")).outcome, "duplicate");
  assert.deepEqual(
    [await settledAt(invoiceId), await count("invoice_settlement"), await count("party_volume_entry"), (await transitionsOf(invoiceId)).length],
    [["issued", null], 1, 0, 0],
  );
  const rejected = await events("fee.settlement_rejected", invoiceId);
  assert.deepEqual(rejected.map((e) => [e.reason, e.correction_id]), [["confirmation_already_withdrawn", early.correctionId]]);
  report = await reconcileLedger(getPool());
  assert.deepEqual([report.withdrawalsWithoutConfirmation, report.missingCredits, report.settledWithoutConfirmation, report.unsettledWithConfirmation], [[], [], [], []]);
  // Its tier is that of a party with no volume.
  const rated = await tieredAllocation(randomUUID(), party, when + 26 * HOUR);
  assert.deepEqual([rated.hold, (await determinationOf(rated.participantInvoice.tier_determination_id)).volume, rated.participantInvoice.rate], [null, "0", "1"]);

  // A valid new confirmation is independent of the withdrawn one.
  assert.equal((await settle(invoiceId, when + 27 * HOUR, when + 27 * HOUR, "pc-valid")).outcome, "credited");
  assert.deepEqual(await settledAt(invoiceId), ["settled", iso(when + 27 * HOUR)]);
  assert.deepEqual((await entries(party.partyId)).map((e) => [e.entry_type, e.amount, e.payment_confirmation_id]), [["credit", "60000", "pc-valid"]]);

  // The same order before the competition is closed: closing later credits nothing for the withdrawn confirmation.
  const second = actor();
  const open = await establishedWhileOpen({ organizer: randomUUID(), bidder: second, amount: 40_000, endMs: when + 30 * HOUR, establishedMs: when + 30 * HOUR + HOUR / 2 });
  const openInvoice = open.invoices[1].invoice_id;
  assert.equal((await withdraw("pc-open", openInvoice, when + 31 * HOUR)).outcome, "recorded_before_confirmation");
  assert.equal((await settle(openInvoice, when + 31 * HOUR, when + 32 * HOUR, "pc-open")).outcome, "withdrawn_before_arrival");
  await open.finish(when + 33 * HOUR);
  assert.deepEqual([(await entries(second.partyId)).length, await settledAt(openInvoice)], [0, ["issued", null]]);
});

test("event integrity D-177: redelivered and concurrent withdrawals, a withdrawal racing its confirmation, and the envelope contract-service writes", async () => {
  // Dates before the real clock: the handlers use the service clock, as they do in operation.
  await fresh(tehran("2026-11-01"));
  const party = actor();
  const when = tehran("2026-11-10", "10:00:00.000");
  const deal = await settledDeal(randomUUID(), party, 60_000, when);
  const invoice = deal.participantInvoice;
  const confirmationId = `pc-${invoice.invoice_id}`;

  // Exactly the envelope and payload of services/contract-service/src/payment/payment-confirmation.ts. Built here: no producer runs.
  const produced = {
    event_id: randomUUID(), event_type: "payment.confirmation_withdrawn", timestamp: iso(when + HOUR), aggregate_id: invoice.invoice_id,
    actor_id: "super-admin-1", anonymous_alias: null, correlation_id: "corr-w", schema_version: 1,
    payload: {
      withdrawal_id: randomUUID(), payment_confirmation_id: confirmationId, invoice_id: invoice.invoice_id, allocation_id: invoice.allocation_id,
      trading_party_id: invoice.liable_party_id, amount: `${invoice.fee}.00`, currency: "IRR", withdrawn_at: iso(when + HOUR), causation_id: randomUUID(),
    },
  };
  // Eight deliveries of the same event at once, as after a consumer restart with an unacknowledged message.
  await Promise.all(Array.from({ length: 8 }, () => onPaymentConfirmationWithdrawn(produced)));
  await onPaymentConfirmationWithdrawn(produced);
  assert.deepEqual(
    [await count("volume_correction"), await count("party_volume_entry WHERE entry_type = 'reversal'"), (await events("fee.payment_confirmation_withdrawn")).length,
      (await transitionsOf(invoice.invoice_id)).length, await settledAt(invoice.invoice_id)],
    [1, 1, 1, 2, ["issued", null]],
  );
  const [stored] = await query<Record<string, any>>("SELECT withdrawal_id, actor_id, source_event_id, correlation_id, causation_id FROM volume_correction");
  assert.deepEqual(stored, {
    withdrawal_id: produced.payload.withdrawal_id, actor_id: "super-admin-1", source_event_id: produced.event_id, correlation_id: "corr-w",
    causation_id: produced.payload.causation_id,
  });
  // A payload without its identifiers is not applied and is retried by the broker, not guessed.
  for (const missing of ["withdrawal_id", "payment_confirmation_id", "invoice_id", "withdrawn_at"]) {
    await assert.rejects(onPaymentConfirmationWithdrawn({ ...produced, payload: { ...produced.payload, [missing]: undefined } }), new RegExp(missing));
  }
  await assert.rejects(onPaymentConfirmationWithdrawn({ ...produced, actor_id: null as unknown as string, payload: { ...produced.payload, withdrawal_id: randomUUID(), payment_confirmation_id: "pc-other" } }), /actor_id/);

  // Eight different withdrawals of one confirmation at once: one is applied, seven are refused and reported.
  const organizerInvoice = deal.organizerInvoice.invoice_id;
  const raced = await Promise.all(Array.from({ length: 8 }, () => withdraw(`pc-${organizerInvoice}`, organizerInvoice, when + 2 * HOUR)));
  assert.deepEqual([raced.filter((r) => r.outcome === "reversed").length, raced.filter((r) => r.outcome === "conflict").length], [1, 7]);
  assert.deepEqual([await count("volume_correction"), await count("party_volume_entry WHERE entry_type = 'reversal'")], [2, 2]);

  // A confirmation and its withdrawal delivered at the same moment, in whichever order they are processed: never settled, never credited.
  for (let round = 0; round < 6; round++) {
    const bidder = actor();
    const opportunityId = await runToEnd({ organizer: randomUUID(), bidder, amount: 10_000, endMs: when + (10 + round) * HOUR });
    await close(opportunityId, bidder, when + (10 + round) * HOUR + 60_000);
    const invoiceId = (await invoicesOf(opportunityId))[1].invoice_id;
    const moment = when + (11 + round) * HOUR;
    const [confirmed, withdrawn] = await Promise.all([settle(invoiceId, moment, moment, `pc-race-${round}`), withdraw(`pc-race-${round}`, invoiceId, moment)]);
    assert.ok(
      (confirmed.outcome === "credited" && withdrawn.outcome === "reversed") || (confirmed.outcome === "withdrawn_before_arrival" && withdrawn.outcome === "recorded_before_confirmation"),
      `${confirmed.outcome}/${withdrawn.outcome}`,
    );
    assert.deepEqual(await settledAt(invoiceId), ["issued", null]);
    const net = await query<{ total: string | null }>("SELECT sum(amount_irr)::text AS total FROM party_volume_entry WHERE invoice_id = $1", [invoiceId]);
    assert.ok(net[0].total === null || net[0].total === "0", String(net[0].total));
  }
  const report = await reconcileLedger(getPool());
  assert.deepEqual(
    [report.missingCredits, report.settledWithoutConfirmation, report.unsettledWithConfirmation, report.creditsOfWithdrawnConfirmations, report.withdrawalsWithoutConfirmation, report.invoicesWithSeveralConfirmations],
    [[], [], [], [], [], []],
  );
});

test("reconciliation D-177: differences between invoices, confirmations, withdrawals and credits are reported and never repaired", async () => {
  await fresh();
  const party = actor();
  const when = tehran("2027-03-10", "10:00:00.000");
  const a = await settledDeal(randomUUID(), party, 60_000, when);
  const b = await settledDeal(randomUUID(), party, 70_000, when + 5 * HOUR);
  const clean = await reconcileLedger(getPool());
  assert.deepEqual(
    [clean.missingCredits, clean.settledWithoutConfirmation, clean.unsettledWithConfirmation, clean.creditsOfWithdrawnConfirmations, clean.withdrawalsWithoutConfirmation, clean.invoicesWithSeveralConfirmations],
    [[], [], [], [], [], []],
  );

  // Faults written directly, as a defect or a manual change would leave them. No service code can produce them.
  const unpaid = (await establishedWhileOpen({ organizer: randomUUID(), bidder: party, amount: 10_000, endMs: when + 20 * HOUR, establishedMs: when + 21 * HOUR })).invoices[1].invoice_id;
  await query("UPDATE invoice SET status = 'settled', settled_at = $2 WHERE invoice_id = $1", [unpaid, iso(when)]);
  await query("UPDATE invoice SET status = 'issued', settled_at = NULL WHERE invoice_id = $1", [a.organizerInvoice.invoice_id]);
  await query(
    `INSERT INTO volume_correction (correction_id, withdrawal_id, payment_confirmation_id, invoice_id, actor_id, withdrawn_at, confirmation_known, before_state)
     VALUES ($1, 'w-fault', $2, $3, 'fixture', $4, true, '{}'::jsonb)`,
    [randomUUID(), `pc-${a.participantInvoice.invoice_id}`, a.participantInvoice.invoice_id, iso(when)],
  );
  await query(
    "INSERT INTO invoice_settlement (payment_confirmation_id, invoice_id, confirmed_at, source) VALUES ('pc-extra', $1, $2, 'event')",
    [b.organizerInvoice.invoice_id, iso(when)],
  );
  const snapshot = async () => [
    await query("SELECT invoice_id, status, settled_at FROM invoice ORDER BY invoice_id"),
    await count("party_volume_entry"), await count("invoice_settlement"), await count("volume_correction"), await count("invoice_status_transition"), await count("outbox_message"),
  ];
  const before = await snapshot();
  const report = await reconcileLedger(getPool());
  assert.deepEqual(report.settledWithoutConfirmation.sort(), [unpaid, a.participantInvoice.invoice_id].sort());
  assert.deepEqual(report.unsettledWithConfirmation, [a.organizerInvoice.invoice_id]);
  assert.deepEqual(report.creditsOfWithdrawnConfirmations.map((c) => [c.paymentConfirmationId, c.tradingPartyId]), [[`pc-${a.participantInvoice.invoice_id}`, party.partyId]]);
  assert.deepEqual(report.invoicesWithSeveralConfirmations, [b.organizerInvoice.invoice_id]);
  assert.deepEqual(report.withdrawalsWithoutConfirmation, []);
  // Reading twice changes nothing: the report is the whole effect.
  assert.deepEqual(await reconcileLedger(getPool()), report);
  assert.deepEqual(await snapshot(), before);
});

test("history D-169: without an approved import the ledger is incomplete, never a zero volume; dry run, exclusions, duplicates and refusals", async () => {
  await fresh(null);
  const party = actor();
  // No approved history: the allocation is held, nothing is invoiced, no rate is assumed.
  const held = await tieredAllocation(randomUUID(), party, tehran("2027-03-01", "09:00:00.000"));
  assert.equal(held.hold, "tiered_ledger_history_incomplete");
  assert.deepEqual([await count("allocation"), await count("invoice"), await count("party_tier_determination")], [0, 0, 0]);

  /** A competition that closed before the ledger recorded closing times; its invoices are confirmed afterwards. */
  const legacyDeal = async (bidder: Actor, amount: number, date: string) => {
    const organizer = randomUUID();
    const opportunityId = await runToEnd({ organizer, bidder, amount, endMs: tehran(date, "08:00:00.000") });
    await close(opportunityId, bidder, tehran(date, "09:00:00.000"));
    await query("UPDATE competition_opportunity SET closed_allocated_at = NULL WHERE opportunity_id = $1", [opportunityId]);
    for (const invoice of await invoicesOf(opportunityId)) assert.equal((await settle(invoice.invoice_id, tehran(date, "10:00:00.000"))).outcome, "recorded");
    return { opportunityId, organizer };
  };
  const legacy = await legacyDeal(party, 300_000, "2027-02-20");
  const syntheticParty = actor();
  const synthetic = await legacyDeal(syntheticParty, 900_000, "2027-02-21");
  // An invoice marked settled with no recorded confirmation: its settlement cannot be verified.
  const unverifiedBidder = actor();
  const unverified = await runToEnd({ organizer: randomUUID(), bidder: unverifiedBidder, amount: 50_000, endMs: tehran("2027-02-22", "08:00:00.000") });
  await close(unverified, unverifiedBidder, tehran("2027-02-22", "09:00:00.000"));
  await query("UPDATE invoice SET status = 'settled', settled_at = $2 WHERE opportunity_id = $1", [unverified, iso(tehran("2027-02-22", "10:00:00.000"))]);
  assert.equal(await count("party_volume_entry"), 0);

  const reconciliation = await reconcileLedger(getPool());
  assert.deepEqual(
    [reconciliation.historyComplete, reconciliation.missingCredits.length, [...new Set(reconciliation.missingCredits.map((m) => m.reason))], reconciliation.settledWithoutConfirmation.length, reconciliation.entryCount],
    [false, 4, ["closed_time_not_recorded"], 2, 0],
  );

  // Dry run: reviewed exclusions, verified rows, refusals. It writes nothing and is reproducible.
  const exclude = [synthetic.opportunityId];
  const plan = await planHistoricalImport(getPool(), exclude);
  assert.deepEqual([plan.rows.length, plan.excluded.length, plan.refused.length, plan.alreadyCredited], [2, 2, 2, 0]);
  assert.deepEqual([...new Set(plan.refused.map((r) => r.reason))], ["payment_confirmation_not_recorded"]);
  assert.deepEqual(plan.totalsByTradingParty, Object.fromEntries([[party.partyId, "300000"], [legacy.organizer, "300000"]].sort(([a], [b]) => a.localeCompare(b))));
  assert.deepEqual([...new Set(plan.rows.map((r) => `${r.closedTimeSource}|${r.closedAllocatedAt}`))], [`outbox:competition.closed_allocated|${iso(tehran("2027-02-20", "09:00:00.000"))}`]);
  assert.equal((await planHistoricalImport(getPool(), exclude)).reportSha256, plan.reportSha256);
  assert.deepEqual([await count("party_volume_entry"), await count("volume_ledger_milestone WHERE milestone = 'history_complete'"), await count("competition_opportunity WHERE closed_allocated_at IS NOT NULL")], [0, 0, 1]);

  // The import runs only for the approved report: not for another hash, another exclusion list, or without the approval reference.
  const importAt = at(tehran("2027-03-02", "10:00:00.000"));
  const approval = { approvedReportSha256: plan.reportSha256, approvalReference: "OWNER-APPROVAL-2027-03-02", excludeOpportunityIds: exclude };
  assert.equal(await code(executeHistoricalImport({ ...approval, approvedReportSha256: "0".repeat(64) }, importAt)), "IMPORT_REPORT_CHANGED");
  assert.equal(await code(executeHistoricalImport({ ...approval, excludeOpportunityIds: [] }, importAt)), "IMPORT_REPORT_CHANGED");
  assert.equal(await code(executeHistoricalImport({ ...approval, approvalReference: " " }, importAt)), "APPROVAL_REFERENCE_REQUIRED");
  assert.equal(await count("party_volume_entry"), 0);

  const imported = await executeHistoricalImport(approval, importAt);
  assert.deepEqual([imported.imported, imported.historyComplete], [2, false]); // refused rows remain: the history is not complete
  const rows = await entries();
  assert.deepEqual(rows.map((e) => [e.entry_type, e.amount, iso(e.qualified_at.getTime()), e.source.import.reportSha256, e.source.import.approvalReference]),
    Array(2).fill(["import", "300000", iso(tehran("2027-02-20", "10:00:00.000")), plan.reportSha256, "OWNER-APPROVAL-2027-03-02"]));
  assert.equal((await tieredAllocation(randomUUID(), actor(), tehran("2027-03-02", "11:00:00.000"))).hold, "tiered_ledger_history_incomplete");

  // Repeating the import duplicates nothing: the old report no longer matches, and a new one has nothing to write.
  assert.equal(await code(executeHistoricalImport(approval, importAt)), "IMPORT_REPORT_CHANGED");
  const second = await planHistoricalImport(getPool(), exclude);
  assert.deepEqual([second.rows.length, second.alreadyCredited, second.refused.length], [0, 2, 2]);
  assert.deepEqual(await executeHistoricalImport({ ...approval, approvedReportSha256: second.reportSha256 }, importAt).then((r) => [r.imported, r.historyComplete]), [0, false]);
  assert.equal(await count("party_volume_entry"), 2);

  // The unverified invoices receive their real confirmations; the next approved report has no refusal and completes the history.
  for (const invoice of await invoicesOf(unverified)) assert.equal((await settle(invoice.invoice_id, tehran("2027-02-22", "10:00:00.000"), tehran("2027-03-02", "12:00:00.000"))).outcome, "credited");
  const last = await planHistoricalImport(getPool(), exclude);
  assert.deepEqual([last.rows.length, last.refused.length, last.alreadyCredited], [0, 0, 4]);
  const completed = await executeHistoricalImport({ ...approval, approvedReportSha256: last.reportSha256 }, at(tehran("2027-03-02", "13:00:00.000")));
  assert.deepEqual([completed.imported, completed.historyComplete, await count("volume_ledger_milestone WHERE milestone = 'history_complete'")], [0, true, 1]);

  // The held opportunity now allocates from the imported volume: 300,000 is the second tier.
  await runAllocationResume(await lease(ALLOCATION_RESUME_JOB, held.opportunityId), "w1", at(tehran("2027-03-03", "09:00:00.000")));
  await establishAll(held.opportunityId, tehran("2027-03-03", "09:00:00.000"));
  const resumed = await invoicesOf(held.opportunityId);
  assert.deepEqual([await holdOf(held.opportunityId), resumed[1].tariff_model, resumed[1].rate, resumed[1].fee, resumed[0].rate], [null, "tiered", "0.8", "8", "1"]);
  assert.equal((await determinationOf(resumed[1].tier_determination_id)).volume, "300000");

  // A party with a settled allocation that has no ledger row is incomplete, not empty: held, and never the Fixed rate.
  const gap = await tieredAllocation(randomUUID(), syntheticParty, tehran("2027-03-03", "10:00:00.000"));
  assert.equal(gap.hold, "tiered_ledger_incomplete");
  assert.equal(await count(`invoice WHERE opportunity_id = '${gap.opportunityId}'`), 0);
});

test("tariff versions D-155, D-159: a new schedule applies to opportunities bound to it; issued invoices and the Fixed model are unaffected", async () => {
  await fresh();
  const party = actor();
  await settledDeal(randomUUID(), party, 200_000, tehran("2027-03-10", "10:00:00.000"));
  const first = await tieredAllocation(randomUUID(), party, tehran("2027-03-11", "09:00:00.000"));
  assert.deepEqual([first.participantInvoice.rate, first.participantInvoice.fee], ["0.8", "8"]);

  // A later opportunity is bound to another published version with other bounds and rates.
  const newVersion = "0d0d0d0d-0d0d-4d0d-8d0d-0d0d0d0d0d0d";
  const newSchedule = [{ upTo: "150000", percent: "2.0" }, { upTo: null, percent: "1.5" }];
  const second = await tieredAllocation(randomUUID(), party, tehran("2027-03-11", "10:00:00.000"), tiered({ tieredSchedule: newSchedule, configVersionId: newVersion }));
  assert.deepEqual([second.participantInvoice.rate, second.participantInvoice.fee], ["1.5", "15"]);
  // Today's live configuration is not read at allocation; only what each opportunity bound.
  await setConfig({ "fees.tariff_model": "fixed", "fees.fixed_percent": "9.9", "fees.tiered_schedule": newSchedule });
  const third = await tieredAllocation(randomUUID(), party, tehran("2027-03-11", "11:00:00.000"));
  assert.equal(third.participantInvoice.tier_determination_id, first.participantInvoice.tier_determination_id);
  assert.equal(third.participantInvoice.rate, "0.8");
  // The invoice issued earlier is exactly as issued, and its evidence still holds the schedule it used.
  assert.deepEqual((await invoicesOf(first.opportunityId))[1], first.participantInvoice);
  const stored = await query<{ schedule: unknown; config_version_id: string }>(
    "SELECT schedule, config_version_id FROM party_tier_determination WHERE determination_id = $1", [second.participantInvoice.tier_determination_id]);
  assert.deepEqual([stored[0].schedule, stored[0].config_version_id], [newSchedule, newVersion]);

  // Fixed stays an independent model: the party's volume plays no part and no determination is made.
  const fixed = await tieredAllocation(randomUUID(), party, tehran("2027-03-11", "12:00:00.000"), feeConditions());
  assert.deepEqual([fixed.participantInvoice.tariff_model, fixed.participantInvoice.rate, fixed.participantInvoice.tier_determination_id], ["fixed", "1", null]);

  // A Tiered binding without a usable schedule or window is held; the Fixed rate is not used in its place.
  for (const broken of [{ tieredSchedule: [{ upTo: null, percent: "1.0" }] }, { tieredSchedule: null }, { tieredWindowDays: null }, { tieredWindowDays: 0 }, { tieredSchedule: SCHEDULE, fixedPercent: "1.0", tieredWindowDays: 1.5 }]) {
    const result = await tieredAllocation(randomUUID(), party, tehran("2027-03-11", "13:00:00.000"), tiered(broken));
    assert.equal(result.hold, "tariff_configuration_unavailable", JSON.stringify(broken));
    assert.equal(await count(`invoice WHERE opportunity_id = '${result.opportunityId}'`), 0);
  }
});

test("foreign currency D-167: non-IRR volume is not calculated; the allocation is held and the ledger accepts IRR only", async () => {
  await fresh();
  const party = actor();
  await settledDeal(randomUUID(), party, 200_000, tehran("2027-03-10", "10:00:00.000"));
  const determinations = await count("party_tier_determination");
  const foreign = await tieredAllocation(randomUUID(), party, tehran("2027-03-11", "09:00:00.000"), tiered(), { transaction_currency: "USD" });
  assert.equal(foreign.hold, "fee_fx_rate_unavailable");
  assert.deepEqual([await count(`allocation WHERE opportunity_id = '${foreign.opportunityId}'`), await count(`invoice WHERE opportunity_id = '${foreign.opportunityId}'`), await count("party_tier_determination")], [0, 0, determinations]);
  // No converted amount can be written: the ledger has no rate to convert with.
  await assert.rejects(
    query(
      `INSERT INTO party_volume_entry (entry_id, trading_party_id, side, entry_type, allocation_id, invoice_id, opportunity_id, payment_confirmation_id,
                                       amount_irr, transaction_amount, transaction_currency, closed_allocated_at, settled_at, qualified_at, source)
       SELECT $1, trading_party_id, side, 'credit', allocation_id, invoice_id, opportunity_id, payment_confirmation_id,
              amount_irr, transaction_amount, 'USD', closed_allocated_at, settled_at, qualified_at, source
         FROM party_volume_entry LIMIT 1`,
      [randomUUID()],
    ),
    /check constraint/,
  );
});

test("prerequisite D-167: while the trading-party identity is unconfirmed no tier is determined, Fixed is not substituted, and Fixed competitions continue", async () => {
  await fresh(tehran("2027-01-02"), false);
  const bidder = actor();
  const organizer = randomUUID();
  // Volume exists and the history is approved; only the identity prerequisite is missing.
  await settledDeal(organizer, bidder, 300_000, tehran("2027-03-05", "10:00:00.000"));
  const held = await tieredAllocation(organizer, bidder, tehran("2027-03-10", "10:00:00.000"));
  assert.equal(held.hold, "tiered_trading_party_identity_unconfirmed");
  assert.deepEqual([held.organizerInvoice, held.participantInvoice, await count("party_tier_determination")], [undefined, undefined, 0]);
  assert.equal(await count(`allocation WHERE opportunity_id = '${held.opportunityId}'`), 0);
  const report = await reconcileLedger(getPool());
  assert.deepEqual([report.historyComplete, report.tradingPartyIdentityConfirmed], [true, false]);
  // The Fixed model is independent: it allocates at its own rate, with no determination.
  const fixed = await runToEnd({ organizer, bidder, amount: 1000, endMs: tehran("2027-03-10", "12:00:00.000") });
  assert.deepEqual(
    (await query<{ tariff_model: string; rate: string; tier_determination_id: string | null }>(
      "SELECT tariff_model, fee_rate_percent::text AS rate, tier_determination_id FROM invoice_obligation WHERE opportunity_id = $1 ORDER BY liable_side", [fixed],
    )).map((i) => [i.tariff_model, i.rate, i.tier_determination_id]),
    [["fixed", "1", null], ["fixed", "1", null]],
  );
  // The retry of the held allocation stays held: time alone never opens Tiered.
  await runAllocationResume(await lease(ALLOCATION_RESUME_JOB, held.opportunityId), "w1", at(tehran("2027-03-11", "10:00:00.000")));
  assert.equal(await holdOf(held.opportunityId), "tiered_trading_party_identity_unconfirmed");
  assert.equal(await count("party_tier_determination"), 0);
});

test("future-dated confirmations D-174, TD-025: a confirmation ahead of the clock is handed back and stores nothing; a payment after its confirmation is refused for good", async () => {
  await fresh();
  const bidder = actor();
  const now = tehran("2027-03-05", "10:00:00.000");
  const opportunityId = await runToEnd({ organizer: randomUUID(), bidder, amount: 60_000, endMs: now - 2 * HOUR });
  await close(opportunityId, bidder, now - HOUR);
  const [organizerInvoice, participantInvoice] = await invoicesOf(opportunityId);
  const send = (invoice: InvoiceRow, confirmedMs: number, paidMs: number | null, clockMs: number, id = `pc-${invoice.invoice_id}`, eventId: string = randomUUID()) =>
    recordPaymentConfirmation(
      { invoiceId: invoice.invoice_id, paymentConfirmationId: id, confirmedAt: iso(confirmedMs), paidAt: paidMs === null ? null : iso(paidMs), fullySettled: true, eventId },
      at(clockMs),
    );
  const ahead = (promise: Promise<unknown>) =>
    assert.rejects(promise, (err: unknown) => err instanceof ConfirmationAheadOfClockError && err.confirmationAheadOfClock === true);
  const untouched = async () =>
    assert.deepEqual(
      [await count("invoice_settlement"), await count("party_volume_entry"), (await invoicesOf(opportunityId)).map((i) => i.status)],
      [0, 0, ["issued", "issued"]],
    );

  // Confirmation time one millisecond after the service clock: no tolerance. The handler fails, so the
  // consumer hands the event back. The same event delivered again while still ahead is reported once.
  const nearEvent = randomUUID();
  await ahead(send(organizerInvoice, now + 1, null, now, "pc-near", nearEvent));
  await ahead(send(organizerInvoice, now + 1, null, now, "pc-near", nearEvent));
  // Far in the future: the same treatment, however long the wait.
  await ahead(send(organizerInvoice, now + 40 * 24 * HOUR, null, now, "pc-far"));
  // A payment later than its own confirmation is contradictory evidence and is refused for good:
  // with the confirmation at the clock, with both in the past, and with both ahead of the clock.
  assert.equal((await send(organizerInvoice, now, now + 1, now)).outcome, "conflict");
  assert.equal((await send(organizerInvoice, now - HOUR, now - 1000, now)).outcome, "conflict");
  assert.equal((await send(organizerInvoice, now + HOUR, now + 2 * HOUR, now)).outcome, "conflict");
  await untouched();
  assert.deepEqual(await events("fee.settlement_rejected"), []);
  const deferred = await events("fee.settlement_deferred");
  assert.deepEqual(deferred.map((e) => [e.reason, e.payment_confirmation_id]), [["confirmation_time_ahead_of_clock", "pc-near"], ["confirmation_time_ahead_of_clock", "pc-far"]]);
  assert.deepEqual([deferred[0].confirmed_at, deferred[0].observed_at, deferred[0].invoice_id, deferred[0].source_event_id], [iso(now + 1), iso(now), organizerInvoice.invoice_id, nearEvent]);
  assert.deepEqual((await events("fee.settlement_conflict")).map((e) => e.reason), ["payment_after_confirmation", "payment_after_confirmation", "payment_after_confirmation"]);

  // A confirmation that was not admitted does not count today, and does not start counting by itself when its date arrives:
  // the party's tier on a later day is decided on zero volume.
  const party = organizerInvoice.liable_party_id;
  const later = await tieredAllocation(party, actor(), tehran("2027-04-20", "10:00:00.000"));
  assert.deepEqual([(await determinationOf(later.organizerInvoice.tier_determination_id)).volume, later.organizerInvoice.rate], ["0", "1"]);
  assert.deepEqual([await count("invoice_settlement"), await count("party_volume_entry")], [0, 0]);

  // The boundary: a confirmation time equal to the clock is accepted; the payment time is kept as evidence only.
  const boundary = tehran("2027-04-21", "10:00:00.000");
  assert.equal((await send(organizerInvoice, boundary, boundary - 3 * 24 * HOUR, boundary)).outcome, "credited");
  const stored = (await query<{ confirmed_at: Date; paid_at: Date; recorded_at: Date }>("SELECT confirmed_at, paid_at, recorded_at FROM invoice_settlement"))[0];
  assert.deepEqual([stored.confirmed_at.getTime(), stored.paid_at.getTime(), stored.recorded_at.getTime()], [boundary, boundary - 3 * 24 * HOUR, boundary]);
  // Qualification follows the confirmation, never the earlier payment time (D-167).
  assert.equal((await entries(party))[0].qualified_at.getTime(), boundary);
  assert.equal((await send(organizerInvoice, boundary, boundary - 3 * 24 * HOUR, boundary + HOUR)).outcome, "duplicate");

  // Publication time is a third, unrelated time: an envelope stamped in the past does not make a
  // confirmation dated after the real clock acceptable.
  const published = { ...paymentEvent({ invoice_id: participantInvoice.invoice_id, payment_confirmation_id: "pc-real-clock", confirmed_at: "2099-01-01T00:00:00.000Z", fully_settled: true }), timestamp: "2000-01-01T00:00:00.000Z" };
  await ahead(onPaymentConfirmed(published));
  assert.equal((await invoicesOf(opportunityId))[1].status, "issued");
  assert.equal(await count("invoice_settlement"), 1);
  // The database rule behind the service: a payment after its confirmation cannot be stored at all.
  await assert.rejects(
    query(
      `INSERT INTO invoice_settlement (payment_confirmation_id, invoice_id, confirmed_at, paid_at, source, recorded_at)
       VALUES ('pc-direct', $1, '2027-01-01T00:00:00Z', '2027-01-02T00:00:00Z', 'event', '2027-01-03T00:00:00Z')`,
      [participantInvoice.invoice_id],
    ),
    /check/i,
  );
});

test("payment event statements: an allocation, party, currency or amount that disagrees with the invoice refuses the event", async () => {
  await fresh();
  const bidder = actor();
  const when = tehran("2027-03-05", "10:00:00.000");
  const opportunityId = await runToEnd({ organizer: randomUUID(), bidder, amount: 60_000, endMs: when - 2 * HOUR });
  await close(opportunityId, bidder, when - HOUR);
  const [invoice, participantInvoice] = await invoicesOf(opportunityId);
  const base = { invoiceId: invoice.invoice_id, paymentConfirmationId: "pc-stated", confirmedAt: iso(when), fullySettled: true, eventId: randomUUID() };
  // Each statement is an event of its own: one event id never carries two contents.
  const outcome = async (extra: Record<string, string>) => (await recordPaymentConfirmation({ ...base, eventId: randomUUID(), ...extra }, at(when))).outcome;

  assert.equal(await outcome({ allocationId: randomUUID() }), "conflict");
  assert.equal(await outcome({ tradingPartyId: participantInvoice.liable_party_id }), "conflict");
  assert.equal(await outcome({ currency: "USD" }), "conflict");
  // One rial less than the invoice, and an amount that differs only far below one rial.
  assert.equal(await outcome({ amountIrr: (BigInt(invoice.fee) - 1n).toString() }), "conflict");
  assert.equal(await outcome({ amountIrr: `${invoice.fee}.0000000001` }), "conflict");
  await assert.rejects(recordPaymentConfirmation({ ...base, amountIrr: "6e2" }, at(when)), /decimal/);
  assert.deepEqual((await events("fee.settlement_conflict")).map((e) => e.reason), ["allocation_mismatch", "trading_party_mismatch", "currency_mismatch", "amount_mismatch", "amount_mismatch"]);
  assert.deepEqual([await count("invoice_settlement"), await count("party_volume_entry"), (await invoicesOf(opportunityId))[0].status], [0, 0, "issued"]);

  // Statements that agree are accepted; the credited volume is the allocation amount, not the fee paid.
  assert.equal(await outcome({ allocationId: invoice.allocation_id, tradingPartyId: invoice.liable_party_id, currency: "IRR", amountIrr: `${invoice.fee}.00` }), "credited");
  const entry = (await entries(invoice.liable_party_id))[0];
  assert.deepEqual([entry.amount, invoice.fee, invoice.basis], ["60000", "600", "60000"]);
});

/**
 * Synthetic international fixtures (Decision D-172, identity contract of PR #45). Country, party type and the
 * legacy id are what identity would know; the ledger is given the generated party id and nothing else.
 * Every value is invented. An identity double supplies the ids, so this is not an identity integration.
 */
const INTERNATIONAL_PARTIES = [
  { label: "Iranian natural person", country: "IR", partyType: "natural_person", representatives: 1 },
  { label: "Iranian company", country: "IR", partyType: "legal_entity", representatives: 2 },
  { label: "foreign natural person", country: "DE", partyType: "natural_person", representatives: 1 },
  { label: "foreign company", country: "AE", partyType: "legal_entity", representatives: 3 },
].map((fixture) => ({ ...fixture, partyId: randomUUID(), legacyId: randomUUID() }));

test("international parties D-172: the ledger knows only the opaque party id; Iranian and foreign persons and companies are aggregated and rated alike, in IRR only", async () => {
  await fresh();

  // The ledger tables have no column that could hold a nationality, a document number or an account or organization id.
  const identityColumns = await query<{ table_name: string; column_name: string }>(
    `SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name IN ('invoice_settlement', 'volume_correction', 'party_volume_entry', 'party_tier_determination', 'volume_ledger_milestone')
        AND column_name ~* '(nationality|country|passport|national|registration|organization|user_account|company)'`,
  );
  assert.deepEqual(identityColumns, []);

  // Day one: every party earns 120,002 IRR in three Fixed deals: through its first and its last
  // representative as a participant, and once as the organizer.
  const actors = new Map<string, Actor[]>();
  let slot = 0;
  const when = () => tehran("2027-03-10", "06:00:00.000") + 30 * 60_000 * slot++;
  for (const fixture of INTERNATIONAL_PARTIES) {
    const representatives = Array.from({ length: fixture.representatives }, () => actor(fixture.partyId));
    assert.equal(new Set(representatives.map((r) => r.accountId)).size, fixture.representatives, fixture.label);
    actors.set(fixture.partyId, representatives);
    await settledDeal(randomUUID(), representatives[0], 60_000, when());
    await settledDeal(randomUUID(), representatives[representatives.length - 1], 40_002, when());
    await settledDeal(fixture.partyId, actor(), 20_000, when());
  }

  for (const fixture of INTERNATIONAL_PARTIES) {
    const rows = await entries(fixture.partyId);
    assert.deepEqual(rows.map((e) => [e.side, e.entry_type, e.amount]), [
      ["winning_participant", "credit", "60000"], ["winning_participant", "credit", "40002"], ["organizer", "credit", "20000"],
    ], fixture.label);
    // Nothing identity knows beyond the party id reaches a ledger row.
    const stored = JSON.stringify(rows);
    for (const hidden of [fixture.legacyId, fixture.partyType, `"${fixture.country}"`]) assert.equal(stored.includes(hidden), false, `${fixture.label}: ${hidden}`);
    assert.equal(await count(`party_volume_entry WHERE trading_party_id = '${fixture.legacyId}'`), 0, fixture.label);
  }
  assert.equal(await count("party_volume_entry WHERE transaction_currency <> 'IRR'"), 0);

  // Day two: the same volume gives every party the same tier, whatever its nationality or type.
  // Four parties with equal volume stay four parties: nothing joins them.
  let minute = 0;
  for (const fixture of INTERNATIONAL_PARTIES) {
    const representative = actors.get(fixture.partyId)![0];
    const next = await tieredAllocation(randomUUID(), representative, tehran("2027-03-11", "09:00:00.000") + 10 * 60_000 * minute++);
    assert.equal(next.hold, null, fixture.label);
    assert.equal(next.participantInvoice.liable_party_id, fixture.partyId, fixture.label);
    assert.deepEqual([next.participantInvoice.tariff_model, next.participantInvoice.rate, next.participantInvoice.fee], ["tiered", "0.8", "8"], fixture.label);
    const determined = await determinationOf(next.participantInvoice.tier_determination_id);
    assert.deepEqual([determined.volume, determined.tier_index, determined.counted.length, determined.tehran_date], ["120002", 1, 3, "2027-03-11"], fixture.label);
  }

  // International identity does not open foreign-currency trading: a non-IRR competition of a foreign party is held.
  const foreignCompany = INTERNATIONAL_PARTIES[3];
  const determinations = await count("party_tier_determination");
  const usd = await tieredAllocation(randomUUID(), actors.get(foreignCompany.partyId)![1], tehran("2027-03-11", "12:00:00.000"), tiered(), { transaction_currency: "USD" });
  assert.equal(usd.hold, "fee_fx_rate_unavailable");
  assert.deepEqual([await count(`invoice WHERE opportunity_id = '${usd.opportunityId}'`), await count("party_tier_determination")], [0, determinations]);
});

test("producer contract v1: the payload contract-service writes is consumed as it stands; a redelivery after a consumer restart and a delayed event for the other party credit once each", async () => {
  // Dates before the real clock: the handler uses the service clock, as it does in operation.
  await fresh(tehran("2026-11-01"));
  const bidder = actor();
  const when = tehran("2026-11-10", "10:00:00.000");
  const opportunityId = await runToEnd({ organizer: randomUUID(), bidder, amount: 60_000, endMs: when - 2 * HOUR });
  await close(opportunityId, bidder, when - HOUR);
  const [organizerInvoice, participantInvoice] = await invoicesOf(opportunityId);
  // Exactly the fields of services/contract-service/src/payment/payment-confirmation.ts. Built here: no producer runs.
  const produced = (invoice: InvoiceRow) => paymentEvent({
    payment_confirmation_id: randomUUID(), invoice_id: invoice.invoice_id, allocation_id: invoice.allocation_id,
    trading_party_id: invoice.liable_party_id, amount: `${invoice.fee}.00`, currency: "IRR",
    paid_at: iso(when), confirmed_at: iso(when + HOUR), fully_settled: true, causation_id: randomUUID(),
  });

  const first = produced(participantInvoice);
  await onPaymentConfirmed(first);
  // The consumer stopped before acknowledging: the broker delivers the same envelope again.
  await onPaymentConfirmed(first);
  await onPaymentConfirmed(first);
  assert.deepEqual(
    (await entries()).map((e) => [e.trading_party_id, e.side, e.entry_type, e.amount, e.payment_confirmation_id]),
    [[participantInvoice.liable_party_id, "winning_participant", "credit", "60000", first.payload.payment_confirmation_id]],
  );

  // The organizer's confirmation arrives later and independently.
  const late = produced(organizerInvoice);
  await onPaymentConfirmed(late);
  await onPaymentConfirmed(first);
  assert.deepEqual([await count("invoice_settlement"), await count("party_volume_entry")], [2, 2]);
  const stored = await query<{ payment_confirmation_id: string; paid_at: Date; confirmed_at: Date; source_event_id: string }>(
    "SELECT payment_confirmation_id, paid_at, confirmed_at, source_event_id FROM invoice_settlement ORDER BY recorded_at",
  );
  assert.deepEqual(
    stored.map((s) => [s.payment_confirmation_id, iso(s.paid_at.getTime()), iso(s.confirmed_at.getTime()), s.source_event_id]),
    [first, late].map((e) => [e.payload.payment_confirmation_id, iso(when), iso(when + HOUR), e.event_id]),
  );
  assert.equal((await events("fee.settlement_conflict")).length + (await events("fee.settlement_rejected")).length, 0);
});

test("identity mapping dry run (PROPOSED, A.7): read-only report of mapped, unmapped and colliding ids; totals are preserved and nothing is written", async () => {
  await fresh();
  // Synthetic ids. Two ids recorded before the contract belong to party P; U has no approved mapping;
  // L3 and L4 would both become Q although they are the two sides of one allocation.
  const [P, L1, L2, U, Q, L3, L4, orgA, orgB] = Array.from({ length: 9 }, () => randomUUID());
  await settledDeal(orgA, actor(L1), 40_000, tehran("2027-03-10", "09:00:00.000"));
  await settledDeal(orgB, actor(L2), 30_000, tehran("2027-03-10", "10:00:00.000"));
  const withUnmapped = await settledDeal(P, actor(U), 20_000, tehran("2027-03-10", "11:00:00.000"));
  const selfDeal = await settledDeal(L3, actor(L4), 10_000, tehran("2027-03-10", "12:00:00.000"));

  const step = (partyId: string, kind = "pre_contract_id") => ({ mappingId: randomUUID(), kind, partyId, effectiveAt: "2027-03-12T00:00:00.000+03:30" });
  const answers = new Map<string, Omit<PartyResolution, "contractVersion" | "recordedId">>([
    [P, { status: "canonical", partyId: P, reason: null, steps: [] }],
    [orgA, { status: "canonical", partyId: orgA, reason: null, steps: [] }],
    [orgB, { status: "canonical", partyId: orgB, reason: null, steps: [] }],
    [L1, { status: "mapped", partyId: P, reason: null, steps: [step(P)] }],
    // Two steps: first to an intermediate party, then joined to P. Identity names the final party.
    [L2, { status: "mapped", partyId: P, reason: null, steps: [step(randomUUID()), step(P, "party_join")] }],
    [L3, { status: "mapped", partyId: Q, reason: null, steps: [step(Q)] }],
    [L4, { status: "mapped", partyId: Q, reason: null, steps: [step(Q)] }],
  ]);
  let asked: string[] = [];
  const resolve = async (recordedId: string): Promise<PartyResolution> => {
    asked.push(recordedId);
    // An id identity does not know answers like an unmapped one.
    return { contractVersion: 1, recordedId, ...(answers.get(recordedId) ?? { status: "unmapped", partyId: null, reason: "NO_APPROVED_MAPPING", steps: [] }) };
  };
  const tables = ["party_volume_entry", "invoice", "invoice_settlement", "volume_ledger_milestone", "party_tier_determination", "outbox_message", "volume_correction"];
  const snapshot = async () => Promise.all(tables.map((t) => count(t)));
  const before = await snapshot();

  // The dry run works inside a read-only transaction: it cannot write.
  const plan = await withTransaction(async (db) => {
    await db.query("SET TRANSACTION READ ONLY");
    return planIdentityMapping(db, resolve);
  });
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual([...asked].sort(), [P, L1, L2, U, L3, L4, orgA, orgB].sort());

  const row = (id: string) => plan.rows.find((r) => r.recordedId === id)!;
  assert.deepEqual([row(L1).classification, row(L1).partyId, row(L1).netVolumeIrr, row(L1).mappingVersion, row(L1).mappingKind], ["mapped", P, "40000", 1, "pre_contract_id"]);
  assert.deepEqual([row(L2).classification, row(L2).partyId, row(L2).mappingVersion, row(L2).mappingKind, row(L2).effectiveAt], ["mapped", P, 2, "party_join", "2027-03-11T20:30:00.000Z"]);
  assert.equal(row(L2).mappingId, answers.get(L2)!.steps[1].mappingId);
  assert.deepEqual([row(U).classification, row(U).partyId, row(U).reason, row(U).netVolumeIrr], ["unmapped", null, "NO_APPROVED_MAPPING", "20000"]);
  assert.deepEqual([row(P).classification, row(P).invoices, row(P).ledgerEntries], ["canonical", 1, 1]);

  // Impact: P's own 20,000 plus 40,000 and 30,000 recorded under its earlier ids. U is not attributed to anyone.
  const impact = (id: string) => plan.impactByParty.find((p) => p.partyId === id)!;
  assert.deepEqual([impact(P).recordedIds, impact(P).volumeUnderOwnIdIrr, impact(P).volumeAfterMappingIrr], [[P, L1, L2].sort(), "20000", "90000"]);
  assert.deepEqual([impact(Q).volumeUnderOwnIdIrr, impact(Q).volumeAfterMappingIrr], ["0", "20000"]);
  // Reconciliation checkpoint: the mapping moves volume between views and never creates or loses any.
  assert.deepEqual(
    [plan.checkpoints.totalNetVolumeIrr, plan.checkpoints.totalAfterMappingIrr, plan.checkpoints.recordedIds, plan.checkpoints.canonical, plan.checkpoints.mapped, plan.checkpoints.unmapped, plan.checkpoints.refused],
    ["200000", "200000", 8, 3, 4, 1, 0],
  );
  // Both sides of one allocation would be one party: reported, never resolved here.
  assert.deepEqual(plan.collisions, [{ kind: "both_sides_of_one_allocation", allocationId: selfDeal.organizerInvoice.allocation_id, partyId: Q, recordedIds: [L3, L4].sort() }]);
  assert.equal(plan.checkpoints.complete, false);

  // The same data and answers give the same report; a changed answer gives another.
  asked = [];
  assert.equal((await planIdentityMapping(getPool(), resolve)).reportSha256, plan.reportSha256);
  answers.set(U, { status: "mapped", partyId: P, reason: null, steps: [step(P)] });
  const withU = await planIdentityMapping(getPool(), resolve);
  assert.notEqual(withU.reportSha256, plan.reportSha256);
  // U was the participant of a competition P organized: mapping it to P is the same collision.
  assert.deepEqual(withU.collisions.map((c) => [c.kind, "allocationId" in c ? c.allocationId : null]).sort(), [
    ["both_sides_of_one_allocation", selfDeal.organizerInvoice.allocation_id], ["both_sides_of_one_allocation", withUnmapped.organizerInvoice.allocation_id],
  ].sort());
  answers.delete(U);

  // Answers that cannot be trusted are refused per id, and the plan is incomplete.
  const invalid: Array<[string, Omit<PartyResolution, "contractVersion" | "recordedId">]> = [
    ["the last step does not lead to the party", { status: "mapped", partyId: P, reason: null, steps: [step(randomUUID())] }],
    ["mapped answer without steps", { status: "mapped", partyId: P, reason: null, steps: [] }],
    ["canonical answer names another party or carries steps", { status: "canonical", partyId: P, reason: null, steps: [] }],
    ["unmapped answer carries a party", { status: "unmapped", partyId: P, reason: null, steps: [] }],
    ["unknown step kind", { status: "mapped", partyId: P, reason: null, steps: [step(P, "merged_by_name")] }],
  ];
  for (const [detail, answer] of invalid) {
    answers.set(L1, answer);
    const refused = await planIdentityMapping(getPool(), resolve);
    assert.deepEqual(refused.collisions.filter((c) => c.kind === "identity_answer_invalid"), [{ kind: "identity_answer_invalid", recordedId: L1, detail }], detail);
    assert.deepEqual([refused.rows.find((r) => r.recordedId === L1)!.classification, refused.checkpoints.refused, refused.checkpoints.totalAfterMappingIrr], ["refused", 1, "200000"], detail);
  }
  // One mapping decision cannot be the last step of two ids.
  const shared = step(P);
  answers.set(L1, { status: "mapped", partyId: P, reason: null, steps: [shared] });
  answers.set(L2, { status: "mapped", partyId: P, reason: null, steps: [shared] });
  assert.deepEqual((await planIdentityMapping(getPool(), resolve)).collisions.filter((c) => c.kind === "mapping_id_reused"), [{ kind: "mapping_id_reused", mappingId: shared.mappingId, recordedIds: [L1, L2].sort() }]);
  // A target that identity itself reports as mapped elsewhere is not final.
  answers.set(L1, { status: "mapped", partyId: L2, reason: null, steps: [step(L2)] });
  answers.set(L2, { status: "mapped", partyId: P, reason: null, steps: [step(P)] });
  assert.deepEqual((await planIdentityMapping(getPool(), resolve)).collisions.filter((c) => c.kind === "target_not_final"), [{ kind: "target_not_final", recordedId: L1, partyId: L2 }]);

  // Identity unreachable, or another contract version: no report at all, or every id refused. Nothing is guessed.
  await assert.rejects(planIdentityMapping(getPool(), async () => { throw new Error("identity unavailable"); }), /identity unavailable/);
  const wrongVersion = await planIdentityMapping(getPool(), async (recordedId) => ({ ...(await resolve(recordedId)), contractVersion: 2 }));
  assert.deepEqual([wrongVersion.checkpoints.refused, wrongVersion.checkpoints.complete, wrongVersion.impactByParty.length], [8, false, 0]);
  assert.deepEqual(await snapshot(), before);
});

test("invoice number D-180: confirmation, withdrawal, reconfirmation and voiding never renumber an invoice or take a number", async () => {
  await fresh();
  const party = actor();
  const when = tehran("2027-03-10", "10:00:00.000");
  const numbers = () =>
    query<{ invoice_id: string; invoice_number: string; number_year: number; number_seq: string }>(
      "SELECT invoice_id, invoice_number, number_year, number_seq::text FROM invoice ORDER BY number_seq",
    );
  const counter = async () => (await query<{ v: string }>("SELECT last_value::text AS v FROM invoice_number_counter WHERE solar_year = 1405"))[0].v;

  // Issued, then confirmed for both liable parties.
  const deal = await settledDeal(randomUUID(), party, 200_000, when);
  const invoiceId = deal.participantInvoice.invoice_id;
  const issued = await numbers();
  const taken = await counter();
  assert.equal(issued.length, 2);
  for (const row of issued) assert.match(row.invoice_number, /^INV-1405-\d{6,}$/);
  const unchanged = async (step: string) => {
    assert.deepEqual(await numbers(), issued, step);
    assert.equal(await counter(), taken, step);
  };

  await withdraw(`pc-${invoiceId}`, invoiceId, when + HOUR);
  assert.deepEqual(await settledAt(invoiceId), ["issued", null]);
  await unchanged("after the withdrawal");

  assert.equal((await settle(invoiceId, when + 3 * HOUR, when + 3 * HOUR, "pc-second")).outcome, "credited");
  assert.deepEqual(await settledAt(invoiceId), ["settled", iso(when + 3 * HOUR)]);
  await unchanged("after the reconfirmation");

  // Debt posted and a second withdrawal: another status, the same number.
  await query("UPDATE invoice SET debt_posted_at = $2 WHERE invoice_id = $1", [invoiceId, iso(when - HOUR)]);
  await withdraw("pc-second", invoiceId, when + 5 * HOUR);
  assert.deepEqual(await settledAt(invoiceId), ["debt_posted", null]);
  await unchanged("after debt posting and a second withdrawal");

  // Voiding. Fixture: no command voids an invoice yet, so the status is set directly; the number is the fact under test.
  await query("UPDATE invoice SET status = 'voided', updated_at = $2 WHERE invoice_id = $1", [invoiceId, iso(when + 6 * HOUR)]);
  await unchanged("after voiding");
  // A voided invoice keeps its number for good: a later change of the opportunity row does not touch it either.
  await query("UPDATE competition_opportunity SET updated_at = clock_timestamp() WHERE opportunity_id = $1", [deal.opportunityId]);
  await unchanged("after a later change of the opportunity");
  await assert.rejects(query("UPDATE invoice SET number_seq = number_seq + 1 WHERE invoice_id = $1", [invoiceId]), /cannot change/);
});

test("invoice read D-179: a payer reads only its own invoices, with number, title, confirmations and history, and nothing confidential", async () => {
  await fresh();
  const payer = actor();
  const other = actor();
  const organizer = randomUUID();
  const when = tehran("2027-03-10", "10:00:00.000");
  // Two deals of the payer (one with a recorded title, one without) and one deal of another party.
  const titled = await runToEnd({ organizer, bidder: payer, amount: 200_000, endMs: when - 2 * HOUR, extra: { title: "Bitumen 60/70, 500 t" } });
  const untitled = await runToEnd({ organizer, bidder: payer, amount: 100_000, endMs: when - 3 * HOUR });
  const foreign = await runToEnd({ organizer, bidder: other, amount: 300_000, endMs: when - 4 * HOUR });
  // Issued at establishment (D-326), the oldest first so that the list order below is the order of issuance.
  await close(foreign, other, when - 3 * HOUR);
  await close(untitled, payer, when - 2 * HOUR);
  await close(titled, payer, when - HOUR);
  const own = (await invoicesOf(titled))[1];
  const others = (await invoicesOf(foreign))[1];
  const numberOf = async (id: string) => (await query<{ n: string }>("SELECT invoice_number AS n FROM invoice WHERE invoice_id = $1", [id]))[0].n;

  // List: only the payer's two invoices, newest first, with number and the publication-time title.
  const list = await listMyInvoices(payer.partyId, { limit: 10, cursor: undefined });
  assert.deepEqual(list.items.map((i) => [i.opportunityId, i.opportunityTitle, i.status, i.outstanding, i.outstandingAmount, i.statusNotice]), [
    [titled, "Bitumen 60/70, 500 t", "issued", true, "2000", null],
    [untitled, null, "issued", true, "1000", null],
  ]);
  assert.equal(list.items[0].invoiceNumber, await numberOf(own.invoice_id));
  assert.match(list.items[0].invoiceNumber, /^INV-1405-\d{6,}$/);
  // A later change of the title in this service's copy cannot happen through any code path; the read is the stored snapshot.
  assert.equal((await query<{ title: string }>("SELECT title FROM competition_opportunity WHERE opportunity_id = $1", [titled]))[0].title, "Bitumen 60/70, 500 t");

  // Stable cursor paging.
  const first = await listMyInvoices(payer.partyId, { limit: 1, cursor: undefined });
  assert.equal(first.items.length, 1);
  const second = await listMyInvoices(payer.partyId, { limit: 1, cursor: first.nextCursor });
  assert.deepEqual([first.items[0].opportunityId, second.items[0].opportunityId, second.nextCursor], [titled, untitled, null]);

  // Search by number: the payer's own number finds it; another party's number and an unused one find nothing.
  const byNumber = async (n: string) => (await listMyInvoices(payer.partyId, { limit: 10, cursor: undefined, invoiceNumber: n })).items.map((i) => i.invoiceId);
  assert.deepEqual(await byNumber(await numberOf(own.invoice_id)), [own.invoice_id]);
  assert.deepEqual(await byNumber((await numberOf(own.invoice_id)).toLowerCase()), [own.invoice_id]);
  assert.deepEqual(await byNumber(await numberOf(others.invoice_id)), []);
  assert.deepEqual(await byNumber("INV-1405-999999"), []);
  assert.equal(await code(listMyInvoices(payer.partyId, { limit: 10, cursor: undefined, invoiceNumber: "1405-1" })), "VALIDATION_FAILED");
  // Filters: the four approved statuses only; partially_paid is not offered.
  assert.equal(await code(listMyInvoices(payer.partyId, { limit: 10, cursor: undefined, status: "partially_paid" })), "VALIDATION_FAILED");
  assert.equal(await code(listMyInvoices(payer.partyId, { limit: 10, cursor: undefined, outstanding: "yes" })), "VALIDATION_FAILED");

  // Confirmation, withdrawal, reconfirmation.
  assert.equal((await settle(own.invoice_id, when)).outcome, "credited");
  assert.deepEqual((await listMyInvoices(payer.partyId, { limit: 10, cursor: undefined, status: "settled" })).items.map((i) => i.invoiceId), [own.invoice_id]);
  assert.deepEqual((await listMyInvoices(payer.partyId, { limit: 10, cursor: undefined, outstanding: "true" })).items.map((i) => i.opportunityId), [untitled]);
  await withdraw(`pc-${own.invoice_id}`, own.invoice_id, when + HOUR);
  const afterWithdrawal = await getMyInvoice(payer.partyId, own.invoice_id);
  assert.deepEqual([afterWithdrawal.status, afterWithdrawal.outstanding, afterWithdrawal.outstandingAmount, afterWithdrawal.settledAt, afterWithdrawal.statusNotice],
    ["issued", true, "2000", null, "payment_confirmation_withdrawn"]);
  assert.equal((await settle(own.invoice_id, when + 3 * HOUR, when + 3 * HOUR, "pc-second")).outcome, "credited");
  const detail = await getMyInvoice(payer.partyId, own.invoice_id);
  assert.deepEqual([detail.status, detail.outstanding, detail.outstandingAmount, detail.settledAt, detail.statusNotice], ["settled", false, "0", iso(when + 3 * HOUR), null]);
  assert.deepEqual(detail.confirmations.map((c) => [c.sequence, c.confirmedAt, c.state, c.withdrawnAt]), [
    [1, iso(when), "withdrawn", iso(when + HOUR)],
    [2, iso(when + 3 * HOUR), "standing", null],
  ]);
  assert.deepEqual(detail.history.map((h) => [h.previousStatus, h.resultingStatus, h.cause, h.confirmationSequence]), [
    ["issued", "settled", "payment_confirmed", 1],
    ["settled", "issued", "confirmation_withdrawn", 1],
    ["issued", "settled", "payment_confirmed", 2],
  ]);
  assert.equal(detail.invoiceNumber, list.items[0].invoiceNumber, "the number did not change");

  // Nothing confidential leaves: no confirmation or correction identifier, operator, event or ledger reference.
  const correction = (await query<{ correction_id: string; withdrawal_id: string; actor_id: string; source_event_id: string }>(
    "SELECT correction_id, withdrawal_id, actor_id, source_event_id FROM volume_correction WHERE invoice_id = $1", [own.invoice_id]))[0];
  const entryIds = (await entries(payer.partyId)).map((e) => e.entry_id);
  const sent = JSON.stringify([detail, afterWithdrawal, await listMyInvoices(payer.partyId, { limit: 10, cursor: undefined })]);
  for (const secret of [`pc-${own.invoice_id}`, "pc-second", correction.correction_id, correction.withdrawal_id, correction.actor_id, correction.source_event_id, "req-1", ...entryIds, payer.partyId, organizer].filter((s): s is string => typeof s === "string" && s.length > 0)) {
    assert.equal(sent.includes(secret), false, `the response must not contain ${secret}`);
  }
  assert.deepEqual(Object.keys(detail).sort(), [
    "allocationId", "confirmations", "currency", "feeAmount", "feeBasisAmount", "feeRatePercent", "history", "invoiceId", "invoiceNumber", "issuedAt",
    "liableSide", "opportunityId", "opportunityTitle", "outstanding", "outstandingAmount", "settledAt", "status", "statusNotice", "syntheticTest", "tariffModel",
  ]);
  assert.equal(detail.syntheticTest, false);
  assert.deepEqual(Object.keys(detail.confirmations[0]).sort(), ["confirmedAt", "paidAt", "sequence", "state", "withdrawnAt"]);
  assert.deepEqual(Object.keys(detail.history[0]).sort(), ["cause", "confirmationSequence", "previousStatus", "recordedAt", "resultingStatus"]);

  // Another party's invoice and an invoice that does not exist give the same answer.
  const refusal = (p: Promise<unknown>) => p.then(() => "ok", (e: DomainError) => JSON.stringify([e.code, e.getStatus(), e.message]));
  const foreignAnswer = await refusal(getMyInvoice(payer.partyId, others.invoice_id));
  assert.equal(foreignAnswer, await refusal(getMyInvoice(payer.partyId, randomUUID())));
  assert.ok(foreignAnswer.startsWith('["NOT_FOUND",404,'), foreignAnswer);
  // The organizer's side of the same deal is a different party's invoice too.
  assert.equal(await refusal(getMyInvoice(payer.partyId, (await invoicesOf(titled))[0].invoice_id)), foreignAnswer);
  // The other party sees its own invoice and none of the payer's.
  assert.deepEqual((await listMyInvoices(other.partyId, { limit: 10, cursor: undefined })).items.map((i) => i.invoiceId), [others.invoice_id]);
});

test("reconfirmation out of order D-177: a new confirmation that overtakes the withdrawal of the old one is kept and counts once the withdrawal is applied", async () => {
  await fresh();
  const bidder = actor();
  const when = tehran("2027-03-10", "10:00:00.000");
  const opportunityId = await runToEnd({ organizer: randomUUID(), bidder, amount: 80_000, endMs: when - 2 * HOUR });
  await close(opportunityId, bidder, when - HOUR);
  const invoice = (await invoicesOf(opportunityId))[1];
  const first = `pc-${invoice.invoice_id}`;

  // C1 settles and credits. Its withdrawal W1 is delayed; the reconfirmation C2 arrives first.
  assert.equal((await settle(invoice.invoice_id, when)).outcome, "credited");
  assert.equal((await settle(invoice.invoice_id, when + 2 * HOUR, when + 2 * HOUR, "pc-reconfirmed")).outcome, "kept_second_confirmation");
  assert.deepEqual(await settledAt(invoice.invoice_id), ["settled", iso(when)]);
  assert.equal((await entries(bidder.partyId)).length, 1, "the kept confirmation credits nothing while the first stands");
  assert.deepEqual((await reconcileLedger(getPool())).invoicesWithSeveralConfirmations, [invoice.invoice_id]);

  // W1 is applied late. The invoice stays settled, now by C2, and the volume is credited again by C2.
  const withdrawal = await withdraw(first, invoice.invoice_id, when + HOUR, {}, when + 3 * HOUR);
  assert.equal(withdrawal.outcome, "reversed");
  assert.deepEqual(await settledAt(invoice.invoice_id), ["settled", iso(when + 2 * HOUR)]);
  const ledger = await entries(bidder.partyId);
  assert.deepEqual(ledger.map((e) => [e.entry_type, e.amount, e.payment_confirmation_id]), [
    ["credit", "80000", first], ["reversal", "-80000", first], ["credit", "80000", "pc-reconfirmed"],
  ]);
  const report = await reconcileLedger(getPool());
  assert.deepEqual([report.invoicesWithSeveralConfirmations, report.settledWithoutConfirmation, report.unsettledWithConfirmation, report.missingCredits, report.creditsOfWithdrawnConfirmations], [[], [], [], [], []]);
  // Repeats of all three events change nothing more.
  assert.equal((await settle(invoice.invoice_id, when + 2 * HOUR, when + 4 * HOUR, "pc-reconfirmed")).outcome, "duplicate");
  assert.equal((await entries(bidder.partyId)).length, 3);

  // Before the competition closes: two confirmations in force give one credit at closing, by the earliest.
  const other = actor();
  const open = await establishedWhileOpen({ organizer: randomUUID(), bidder: other, amount: 40_000, endMs: when - 2 * HOUR, establishedMs: when - HOUR });
  const unpaid = open.invoices[1];
  assert.equal((await settle(unpaid.invoice_id, when)).outcome, "recorded");
  assert.equal((await settle(unpaid.invoice_id, when + HOUR, when + HOUR, "pc-other-second")).outcome, "kept_second_confirmation");
  await open.finish(when + 5 * HOUR);
  assert.deepEqual((await entries(other.partyId)).map((e) => [e.entry_type, e.payment_confirmation_id]), [["credit", `pc-${unpaid.invoice_id}`]]);
});

test("history D-169: a withdrawal that commits while the import is starting stops the import; nothing is credited that nobody would reverse", async () => {
  await fresh(null);
  const bidder = actor();
  const when = tehran("2027-02-10", "10:00:00.000");
  const deal = await settledDeal(randomUUID(), bidder, 50_000, when);
  // The history is made importable: the credits written by the events are set aside as if they had never been written.
  await withTransaction(async (db) => {
    await db.query("SET LOCAL session_replication_role = replica");
    await db.query("DELETE FROM party_volume_entry");
  });
  const plan = await planHistoricalImport(getPool());
  assert.equal(plan.rows.length, 2);
  const approval = { approvedReportSha256: plan.reportSha256, approvalReference: "TEST-OWNER-APPROVAL-RACE" };
  // Between the first plan and the party locks, the participant's confirmation is withdrawn and committed.
  const racing = executeHistoricalImport(approval, at(when + 2 * HOUR), async () => {
    await withdraw(`pc-${deal.participantInvoice.invoice_id}`, deal.participantInvoice.invoice_id, when + HOUR);
  });
  assert.equal(await code(racing), "IMPORT_REPORT_CHANGED");
  assert.equal(await count("party_volume_entry"), 0, "nothing was imported");
  assert.equal(await historyComplete(getPool()), false);
  // A new dry run after the withdrawal imports only what still stands.
  const again = await planHistoricalImport(getPool());
  assert.deepEqual(again.rows.map((r) => r.invoiceId), [deal.organizerInvoice.invoice_id]);
  assert.equal((await executeHistoricalImport({ approvedReportSha256: again.reportSha256, approvalReference: "TEST-OWNER-APPROVAL-RACE-2" }, at(when + 3 * HOUR))).imported, 1);
  assert.deepEqual((await reconcileLedger(getPool())).creditsOfWithdrawnConfirmations, []);
});

test("financial records V11: an issued invoice cannot be removed or have its party, amounts, rate or tariff changed, and no financial table can be truncated", async () => {
  await fresh();
  const bidder = actor();
  const when = tehran("2027-03-10", "10:00:00.000");
  const deal = await settledDeal(randomUUID(), bidder, 50_000, when);
  const id = deal.participantInvoice.invoice_id;
  await assert.rejects(query("DELETE FROM invoice WHERE invoice_id = $1", [id]), /cannot be removed/);
  for (const change of [
    "fee_amount_irr = fee_amount_irr + 1", "fee_basis_amount = 1", "fee_rate_percent = 0", "liable_party_id = gen_random_uuid()",
    "liable_side = 'organizer'", "tariff_model = 'tiered'", "issued_at = issued_at - interval '1 day'", "opportunity_id = gen_random_uuid()",
    "tariff_config_version_id = gen_random_uuid()", "fx_rate = 1",
  ]) {
    await assert.rejects(query(`UPDATE invoice SET ${change} WHERE invoice_id = $1`, [id]), /cannot change|violates/, change);
  }
  // What the service itself changes stays possible.
  await query("UPDATE invoice SET updated_at = updated_at WHERE invoice_id = $1", [id]);
  for (const table of ["invoice", "invoice_settlement", "invoice_status_transition", "volume_correction", "party_volume_entry", "party_tier_determination", "volume_ledger_milestone"]) {
    await assert.rejects(query(`TRUNCATE ${table} CASCADE`), /cannot be truncated|cannot be removed/, table);
  }
  assert.equal(await count("invoice"), 2);
  assert.equal(await count("party_volume_entry"), 2);
});

test("confirmations D-177: of three confirmations with two withdrawn, the one that remains settles the invoice and is credited once", async () => {
  await fresh();
  const bidder = actor();
  const when = tehran("2027-03-12", "10:00:00.000");
  const opportunityId = await runToEnd({ organizer: randomUUID(), bidder, amount: 70_000, endMs: when - 2 * HOUR });
  await close(opportunityId, bidder, when - HOUR);
  const invoice = (await invoicesOf(opportunityId))[1];
  const id = invoice.invoice_id;
  assert.equal((await settle(id, when, when, "pc-a")).outcome, "credited");
  assert.equal((await settle(id, when + HOUR, when + HOUR, "pc-b")).outcome, "kept_second_confirmation");
  assert.equal((await settle(id, when + 2 * HOUR, when + 2 * HOUR, "pc-c")).outcome, "kept_second_confirmation");
  // The middle one is withdrawn first: it decided nothing, so neither the status nor the volume moves.
  await withdraw("pc-b", id, when + 3 * HOUR);
  assert.deepEqual(await settledAt(id), ["settled", iso(when)]);
  assert.deepEqual((await entries(bidder.partyId)).map((e) => [e.entry_type, e.payment_confirmation_id]), [["credit", "pc-a"]]);
  // The deciding one is withdrawn: the invoice stays settled by the last that stands, which earns the credit.
  await withdraw("pc-a", id, when + 4 * HOUR);
  assert.deepEqual(await settledAt(id), ["settled", iso(when + 2 * HOUR)]);
  assert.deepEqual((await entries(bidder.partyId)).map((e) => [e.entry_type, e.amount, e.payment_confirmation_id]), [
    ["credit", "70000", "pc-a"], ["reversal", "-70000", "pc-a"], ["credit", "70000", "pc-c"],
  ]);
  const report = await reconcileLedger(getPool());
  assert.deepEqual([report.invoicesWithSeveralConfirmations, report.missingCredits, report.creditsOfWithdrawnConfirmations, report.settledWithoutConfirmation], [[], [], [], []]);
  // The last one too: unpaid again, and the volume nets to zero.
  await withdraw("pc-c", id, when + 5 * HOUR);
  assert.deepEqual(await settledAt(id), ["issued", null]);
  assert.equal((await entries(bidder.partyId)).reduce((sum, e) => sum + Number(e.amount), 0), 0);
});

test("payment time TD-025: a confirmation handed back is admitted once the clock reaches its time; a withdrawal that arrives while it waits is kept in order and the payment is never admitted", async () => {
  await fresh();
  const party = actor();
  const when = tehran("2027-03-10", "10:00:00.000");
  const opportunityId = await runToEnd({ organizer: randomUUID(), bidder: party, amount: 60_000, endMs: when - 2 * HOUR });
  await close(opportunityId, party, when - HOUR);
  const [organizerInvoice, participantInvoice] = (await invoicesOf(opportunityId)).map((i) => i.invoice_id);
  const ahead = (promise: Promise<unknown>) => assert.rejects(promise, (err: unknown) => err instanceof ConfirmationAheadOfClockError);

  // Five seconds ahead: handed back, nothing stored. Evaluated again one millisecond early: still handed back.
  await ahead(settle(participantInvoice, when + 5000, when, "pc-a"));
  await ahead(settle(participantInvoice, when + 5000, when + 4999, "pc-a"));
  assert.deepEqual([await count("invoice_settlement"), await settledAt(participantInvoice)], [0, ["issued", null]]);
  // Evaluated again at its own time: admitted, with the time it states.
  assert.equal((await settle(participantInvoice, when + 5000, when + 5000, "pc-a")).outcome, "credited");
  assert.deepEqual([await count("invoice_settlement"), await settledAt(participantInvoice)], [1, ["settled", iso(when + 5000)]]);
  assert.equal((await settle(participantInvoice, when + 5000, when + 6000, "pc-a")).outcome, "duplicate");

  // A confirmation one hour ahead waits. Its withdrawal arrives meanwhile and is recorded.
  await ahead(settle(organizerInvoice, when + HOUR, when, "pc-b"));
  const withdrawal = await withdraw("pc-b", organizerInvoice, when + 10 * 60_000);
  assert.deepEqual([withdrawal.outcome, withdrawal.reversalEntryId], ["recorded_before_confirmation", null]);
  // Still ahead after the withdrawal: handed back again, as it would be up to the dead letter. Nothing is stored for it.
  await ahead(settle(organizerInvoice, when + HOUR, when + 30 * 60_000, "pc-b"));
  assert.deepEqual([await count("invoice_settlement"), await settledAt(organizerInvoice)], [1, ["issued", null]]);
  // Evaluated again after its time, from a retry or from a replay of the dead letter: kept as evidence, never admitted.
  assert.equal((await settle(organizerInvoice, when + HOUR, when + HOUR, "pc-b")).outcome, "withdrawn_before_arrival");
  assert.equal((await settle(organizerInvoice, when + HOUR, when + 40 * 24 * HOUR, "pc-b")).outcome, "duplicate");
  assert.deepEqual([await settledAt(organizerInvoice), await count("party_volume_entry"), (await transitionsOf(organizerInvoice)).length], [["issued", null], 1, 0]);
  assert.deepEqual((await events("fee.settlement_rejected", organizerInvoice)).map((e) => [e.reason, e.correction_id]), [["confirmation_already_withdrawn", withdrawal.correctionId]]);
  const report = await reconcileLedger(getPool());
  assert.deepEqual([report.withdrawalsWithoutConfirmation, report.missingCredits, report.settledWithoutConfirmation, report.unsettledWithConfirmation], [[], [], [], []]);
});

test("payment time TD-025, real broker: a confirmation ahead of the clock is redelivered and applied when its time has come; one that stays ahead ends in the dead-letter queue with nothing stored", async () => {
  assert.ok(process.env.RABBITMQ_URL, "RABBITMQ_URL is required: this test needs a real broker");
  await fresh(tehran("2026-11-01"));
  const bidder = actor();
  const when = tehran("2026-11-12", "10:00:00.000");
  const opportunityId = await runToEnd({ organizer: randomUUID(), bidder, amount: 60_000, endMs: when - 2 * HOUR });
  await close(opportunityId, bidder, when - HOUR);
  const [organizerInvoice, participantInvoice] = await invoicesOf(opportunityId);
  const produced = (invoice: InvoiceRow, confirmedMs: number) => paymentEvent({
    payment_confirmation_id: randomUUID(), invoice_id: invoice.invoice_id, allocation_id: invoice.allocation_id,
    trading_party_id: invoice.liable_party_id, amount: `${invoice.fee}.00`, currency: "IRR",
    paid_at: iso(when), confirmed_at: iso(confirmedMs), fully_settled: true, causation_id: randomUUID(),
  });
  const inbox = `competition-service.inbox.test-${randomUUID()}`;
  const parking = heldPaymentEvents(inbox).queue;
  const saved = { sw: process.env.FINANCIAL_PAYMENT_EVENTS_ENABLED, ttl: process.env.EVENT_DEDUP_TTL_SECONDS };
  process.env.EVENT_DEDUP_TTL_SECONDS = "600";
  process.env.FINANCIAL_PAYMENT_EVENTS_ENABLED = "true";
  const failures: Array<{ error: string; retriedInPlace: boolean }> = [];
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const connection = await require("amqplib").connect(process.env.RABBITMQ_URL);
  const admin = await connection.createChannel();
  const depth = async (queue: string) => (await admin.checkQueue(queue)).messageCount as number;
  const until = async (what: string, check: () => Promise<boolean>) => {
    for (let i = 0; i < 300; i++) {
      if (await check()) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.fail(`timed out waiting for: ${what}`);
  };
  const publisher = await createPublisher();
  const handlers = eventHandlers();
  const stop = await startConsumer({
    queue: inbox, bindings: Object.keys(handlers), handlers, held: heldPaymentEvents(inbox), maxDeliveries: 5, redeliveryDelayMs: 400,
    onFailure: (failure) => failures.push(failure),
  });
  try {
    // 1. Two seconds ahead of the real clock: handed back at least once, then applied with the time it states.
    const soonMs = Date.now() + 2000;
    await publisher.publish(produced(participantInvoice, soonMs) as never);
    await until("the confirmation is applied", async () => (await count("invoice_settlement")) === 1);
    assert.deepEqual(await settledAt(participantInvoice.invoice_id), ["settled", iso(soonMs)]);
    assert.ok(failures.length >= 1, "the event was handed back before its time");
    assert.ok(failures.every((f) => /ahead of the ledger clock/.test(f.error) && f.retriedInPlace === false), JSON.stringify(failures));
    assert.equal(await depth(`${inbox}.dlq`), 0);

    // 2. One hour ahead: every delivery is handed back and the event ends in the dead-letter queue. Nothing is stored.
    await publisher.publish(produced(organizerInvoice, Date.now() + HOUR) as never);
    await until("the event is dead-lettered", async () => (await depth(`${inbox}.dlq`)) === 1);
    assert.equal(await depth(inbox), 0);
    assert.equal(await count("invoice_settlement"), 1);
    assert.deepEqual(await settledAt(organizerInvoice.invoice_id), ["issued", null]);
    // The wait is reported once, however often the event was delivered.
    assert.deepEqual((await events("fee.settlement_deferred", organizerInvoice.invoice_id)).map((e) => e.reason), ["confirmation_time_ahead_of_clock"]);
    await stop();
  } finally {
    await publisher.close();
    for (const queue of [inbox, `${inbox}.dlq`, parking]) await admin.deleteQueue(queue).catch(() => undefined);
    await connection.close().catch(() => undefined);
    for (const [name, value] of [["FINANCIAL_PAYMENT_EVENTS_ENABLED", saved.sw], ["EVENT_DEDUP_TTL_SECONDS", saved.ttl]] as const) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test("payment events switch, real broker: an event queued before a restart with the switch off is held, not acknowledged away, and is applied once when the switch is on", async () => {
  // A check that cannot run is a failure, not a pass.
  assert.ok(process.env.RABBITMQ_URL, "RABBITMQ_URL is required: this test needs a real broker");
  // Dates before the real clock: the handlers use the service clock, as in operation.
  await fresh(tehran("2026-11-01"));
  const bidder = actor();
  const when = tehran("2026-11-12", "10:00:00.000");
  const opportunityId = await runToEnd({ organizer: randomUUID(), bidder, amount: 60_000, endMs: when - 2 * HOUR });
  await close(opportunityId, bidder, when - HOUR);
  const [organizerInvoice, participantInvoice] = await invoicesOf(opportunityId);
  const produced = (invoice: InvoiceRow) => paymentEvent({
    payment_confirmation_id: randomUUID(), invoice_id: invoice.invoice_id, allocation_id: invoice.allocation_id,
    trading_party_id: invoice.liable_party_id, amount: `${invoice.fee}.00`, currency: "IRR",
    paid_at: iso(when), confirmed_at: iso(when + HOUR), fully_settled: true, causation_id: randomUUID(),
  });

  const inbox = `competition-service.inbox.test-${randomUUID()}`;
  const parking = heldPaymentEvents(inbox).queue;
  const saved = { sw: process.env.FINANCIAL_PAYMENT_EVENTS_ENABLED, ttl: process.env.EVENT_DEDUP_TTL_SECONDS };
  process.env.EVENT_DEDUP_TTL_SECONDS = "600";
  const failures: unknown[] = [];
  /** One start of the service's consumer, as workers.ts does it, with the switch in the given position. */
  const start = (on: boolean) => {
    process.env.FINANCIAL_PAYMENT_EVENTS_ENABLED = on ? "true" : "false";
    const handlers = eventHandlers();
    return startConsumer({
      queue: inbox, bindings: Object.keys(handlers), handlers, held: heldPaymentEvents(inbox), maxDeliveries: 5,
      onFailure: (failure) => failures.push(failure),
    });
  };
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const connection = await require("amqplib").connect(process.env.RABBITMQ_URL);
  const admin = await connection.createChannel();
  const depth = async (queue: string) => (await admin.checkQueue(queue)).messageCount as number;
  const until = async (what: string, check: () => Promise<boolean>) => {
    for (let i = 0; i < 300; i++) {
      if (await check()) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.fail(`timed out waiting for: ${what}`);
  };
  const publisher = await createPublisher();
  try {
    // 1. Switch on: the queue exists and is bound. The service stops; an event is published and waits in its queue.
    await (await start(true))();
    const first = produced(participantInvoice);
    await publisher.publish(first as never);
    await until("the event waits in the inbox", async () => (await depth(inbox)) === 1);

    // 2. Restart with the switch off. The waiting event is moved to the parking queue, not acknowledged away,
    //    and nothing is applied. An event published now is routed to the parking queue by the broker itself.
    const stopOff = await start(false);
    await until("the waiting event is parked", async () => (await depth(parking)) === 1 && (await depth(inbox)) === 0);
    const second = produced(organizerInvoice);
    await publisher.publish(second as never);
    await until("the new event is parked", async () => (await depth(parking)) === 2);
    assert.equal(await depth(inbox), 0);
    assert.equal(await count("invoice_settlement"), 0);
    assert.deepEqual(await settledAt(participantInvoice.invoice_id), ["issued", null]);
    assert.equal((await entries()).length, 0);
    await stopOff();
    // A second restart with the switch off loses nothing either.
    await (await start(false))();
    assert.equal(await depth(parking), 2);

    // 3. Restart with the switch on: both held events are applied, once each.
    const stopOn = await start(true);
    await until("both invoices are settled", async () => (await count("invoice_settlement")) === 2 && (await entries()).length === 2);
    await until("the parking queue is empty", async () => (await depth(parking)) === 0);
    assert.deepEqual(await settledAt(participantInvoice.invoice_id), ["settled", iso(when + HOUR)]);
    assert.deepEqual(await settledAt(organizerInvoice.invoice_id), ["settled", iso(when + HOUR)]);
    // The same event delivered again, now through the inbox: applied once.
    await publisher.publish(first as never);
    await until("the redelivery is consumed", async () => (await depth(inbox)) === 0);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(await count("invoice_settlement"), 2);
    assert.equal((await entries()).length, 2);
    await stopOn();
    assert.deepEqual(failures, []);
  } finally {
    await publisher.close();
    for (const queue of [inbox, `${inbox}.dlq`, parking]) await admin.deleteQueue(queue).catch(() => undefined);
    await connection.close().catch(() => undefined);
    for (const [name, value] of [["FINANCIAL_PAYMENT_EVENTS_ENABLED", saved.sw], ["EVENT_DEDUP_TTL_SECONDS", saved.ttl]] as const) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test("payment events parking queue, real broker: when the parking queue is gone a held event is not acknowledged; the consumer starts again, declares the queue and parks it", async () => {
  assert.ok(process.env.RABBITMQ_URL, "RABBITMQ_URL is required: this test needs a real broker");
  const inbox = `competition-service.inbox.test-${randomUUID()}`;
  const held = { ...heldPaymentEvents(inbox), apply: false };
  const parking = held.queue;
  const savedTtl = process.env.EVENT_DEDUP_TTL_SECONDS;
  process.env.EVENT_DEDUP_TTL_SECONDS = "600";
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const connection = await require("amqplib").connect(process.env.RABBITMQ_URL);
  const admin = await connection.createConfirmChannel();
  // A lookup of a queue that does not exist closes the channel it was asked on: each look has its own; -1 is "no such queue".
  const depth = async (queue: string): Promise<number> => {
    const look = await connection.createChannel();
    look.on("error", () => undefined);
    try {
      const count = (await look.checkQueue(queue)).messageCount as number;
      await look.close().catch(() => undefined);
      return count;
    } catch (err) {
      if ((err as { code?: number }).code === 404) return -1;
      throw err;
    }
  };
  const until = async (what: string, check: () => Promise<boolean> | boolean) => {
    for (let i = 0; i < 300; i++) {
      if (await check()) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.fail(`timed out waiting for: ${what}`);
  };
  const failures: Array<{ eventId: string | null; error: string }> = [];
  let starts = 0;
  let ready = 0;
  const stop = keepConsumer(
    (onClosed, signal) => {
      starts++;
      return startConsumer({ queue: inbox, bindings: [], handlers: {}, held, maxDeliveries: 5, signal, onClosed, onFailure: (failure) => failures.push(failure) })
        .then((close) => { ready++; return close; });
    },
    () => undefined,
    100,
  );
  try {
    // The whole start, with its bindings: a queue deleted between the declaration and a binding would end
    // the start itself, and the next start would declare the queue again before the event arrives.
    await until("the consumer is consuming", () => ready === 1);
    await until("the parking queue is declared", async () => (await depth(parking)) === 0);
    // The parking queue disappears while the consumer runs, and a held event is still found in the inbox.
    await admin.deleteQueue(parking);
    const event = paymentEvent({ invoice_id: randomUUID() });
    await new Promise<void>((resolve, reject) => {
      admin.sendToQueue(inbox, Buffer.from(JSON.stringify(event)), { persistent: true, messageId: event.event_id }, (err: Error | null) => (err ? reject(err) : resolve()));
    });
    await until("the refused parking is reported", () => failures.length >= 1);
    assert.equal(failures[0].eventId, event.event_id);
    assert.match(failures[0].error, /EVENT_NOT_PARKED/);
    // Not acknowledged: the broker has it again, the new consumer declares the queue and parks it there.
    await until("the consumer has started again", () => starts >= 2);
    await until("the event is in the parking queue", async () => (await depth(parking)) === 1);
    const parked = await admin.get(parking, { noAck: true });
    assert.equal(JSON.parse(parked.content.toString("utf8")).event_id, event.event_id);
    assert.deepEqual([await depth(inbox), await depth(`${inbox}.dlq`)], [0, 0]);
  } finally {
    await stop().catch(() => undefined);
    for (const queue of [inbox, `${inbox}.dlq`, parking]) await admin.deleteQueue(queue).catch(() => undefined);
    await connection.close().catch(() => undefined);
    if (savedTtl === undefined) delete process.env.EVENT_DEDUP_TTL_SECONDS; else process.env.EVENT_DEDUP_TTL_SECONDS = savedTtl;
  }
});

test("payment events parking queue, real broker: a held message that keeps failing after switch-on is dead-lettered at the delivery limit and does not block the others", async () => {
  assert.ok(process.env.RABBITMQ_URL, "RABBITMQ_URL is required: this test needs a real broker");
  const inbox = `competition-service.inbox.test-${randomUUID()}`;
  const held = (apply: boolean) => ({ ...heldPaymentEvents(inbox), apply });
  const parking = held(false).queue;
  const savedTtl = process.env.EVENT_DEDUP_TTL_SECONDS;
  process.env.EVENT_DEDUP_TTL_SECONDS = "600";
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const connection = await require("amqplib").connect(process.env.RABBITMQ_URL);
  const admin = await connection.createChannel();
  const depth = async (queue: string) => (await admin.checkQueue(queue)).messageCount as number;
  const until = async (what: string, check: () => Promise<boolean>) => {
    for (let i = 0; i < 300; i++) {
      if (await check()) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.fail(`timed out waiting for: ${what}`);
  };
  const publisher = await createPublisher();
  const poison = paymentEvent({ invoice_id: randomUUID() });
  const good = paymentEvent({ invoice_id: randomUUID() });
  const attempts = new Map<string, number>();
  const failures: Array<{ eventId: string | null }> = [];
  try {
    // Switch off: both events are routed to the parking queue, the failing one first.
    await (await startConsumer({ queue: inbox, bindings: [], handlers: {}, held: held(false), maxDeliveries: 3 }))();
    await publisher.publish(poison as never);
    await publisher.publish(good as never);
    await until("both events are parked", async () => (await depth(parking)) === 2);

    // Switch on, with a handler that always fails for the first event.
    const stop = await startConsumer({
      queue: inbox, bindings: [], held: held(true), maxDeliveries: 3,
      handlers: {
        "payment.confirmed": async (envelope) => {
          attempts.set(envelope.event_id, (attempts.get(envelope.event_id) ?? 0) + 1);
          if (envelope.event_id === poison.event_id) throw new Error("cannot be applied");
        },
      },
      onFailure: (failure) => failures.push(failure),
    });
    await until("the failing event is dead-lettered", async () => (await depth(`${inbox}.dlq`)) === 1);
    await until("the other event is applied and the parking queue is empty", async () => attempts.get(good.event_id) === 1 && (await depth(parking)) === 0);
    await stop();
    const tries = attempts.get(poison.event_id) ?? 0;
    assert.ok(tries >= 3 && tries <= 4, `the failing event was tried ${tries} times, bounded by the limit`);
    assert.ok(failures.length === tries && failures.every((f) => f.eventId === poison.event_id));
    assert.equal(attempts.get(good.event_id), 1);
    // The dead-lettered message is the failing event, intact.
    const dead = await admin.get(`${inbox}.dlq`, { noAck: true });
    assert.equal(JSON.parse(dead.content.toString("utf8")).event_id, poison.event_id);
  } finally {
    await publisher.close();
    for (const queue of [inbox, `${inbox}.dlq`, parking]) await admin.deleteQueue(queue).catch(() => undefined);
    await connection.close().catch(() => undefined);
    if (savedTtl === undefined) delete process.env.EVENT_DEDUP_TTL_SECONDS; else process.env.EVENT_DEDUP_TTL_SECONDS = savedTtl;
  }
});

test("event consumer, real broker: one connection at a time; a connection closed from outside is replaced by one consumer; a closed channel ends no process; stop waits; a failed start leaves no connection", async () => {
  assert.ok(process.env.RABBITMQ_URL, "RABBITMQ_URL is required: this test needs a real broker");
  assert.ok(process.env.RABBITMQ_MANAGEMENT_URL, "RABBITMQ_MANAGEMENT_URL is required: the test closes a connection from outside");
  const broker = new URL(process.env.RABBITMQ_URL);
  const authorization = `Basic ${Buffer.from(`${decodeURIComponent(broker.username)}:${decodeURIComponent(broker.password)}`).toString("base64")}`;
  type Listed = { name: string; user_provided_name?: string };
  const connectionsNamed = async (name: string) => {
    const res = await fetch(`${process.env.RABBITMQ_MANAGEMENT_URL}/api/connections`, { headers: { authorization } });
    assert.equal(res.status, 200);
    return ((await res.json()) as Listed[]).filter((c) => c.user_provided_name === name);
  };
  const run = randomUUID();
  const inbox = `competition-service.inbox.test-${run}`;
  const eventType = `test.reconnect.${run}`;
  const name = `test consumer ${run}`;
  const savedTtl = process.env.EVENT_DEDUP_TTL_SECONDS;
  process.env.EVENT_DEDUP_TTL_SECONDS = "600";
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const connection = await require("amqplib").connect(process.env.RABBITMQ_URL);
  const admin = await connection.createChannel();
  admin.on("error", () => undefined);
  connection.on("error", () => undefined);
  // Declared here exactly as the consumer declares them, so that the queue can be inspected before the consumer is up.
  await admin.assertQueue(`${inbox}.dlq`, { durable: true });
  await admin.assertQueue(inbox, {
    durable: true,
    arguments: { "x-dead-letter-exchange": "", "x-dead-letter-routing-key": `${inbox}.dlq`, "x-queue-type": "quorum", "x-delivery-limit": 5 },
  });
  const consumers = async () => (await admin.checkQueue(inbox)).consumerCount as number;
  const until = async (what: string, check: () => Promise<boolean> | boolean, tries = 300) => {
    for (let i = 0; i < tries; i++) {
      if (await check()) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.fail(`timed out waiting for: ${what}`);
  };
  const rejections: unknown[] = [];
  const onRejection = (reason: unknown) => rejections.push(reason);
  process.on("unhandledRejection", onRejection);
  const publisher = await createPublisher();
  const event = () => ({ ...paymentEvent({}), event_type: eventType });
  const handled: string[] = [];
  let hold: { id: string; entered: () => void; release: Promise<void> } | null = null;
  let starts = 0;
  let closed = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let consumerChannel: any = null;
  const errors: string[] = [];
  const start = (slowMs: number) => async (onClosed: () => void) => {
    starts++;
    // Slower than the retry interval: ticks arrive while this attempt is still running.
    await new Promise((resolve) => setTimeout(resolve, slowMs));
    return startConsumer({
      queue: inbox, connectionName: name, bindings: [eventType], maxDeliveries: 5,
      handlers: {
        [eventType]: async (envelope) => {
          if (hold && hold.id === envelope.event_id) {
            hold.entered();
            await hold.release;
          }
          handled.push(envelope.event_id);
        },
      },
      onClosed: () => { closed++; onClosed(); },
      onChannel: (channel) => { consumerChannel = channel; },
    });
  };
  let stop: (() => Promise<void>) | null = null;
  try {
    // 1. A start slower than the retry interval still gives one attempt and one consumer.
    stop = keepConsumer(start(400), (err) => errors.push(err.message), 100);
    await until("the consumer is on the queue", async () => (await consumers()) === 1);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.deepEqual([starts, await consumers()], [1, 1]);
    const a = event();
    await publisher.publish(a as never);
    await until("the first event is handled", () => handled.includes(a.event_id));

    // 2. The connection is closed from outside while a handler is running. Its acknowledgement then meets a
    //    closed channel; that must not become an unhandled rejection, which would end the process.
    const b = event();
    let release = () => undefined as void;
    const entered = new Promise<void>((resolve) => {
      hold = { id: b.event_id, entered: resolve, release: new Promise<void>((free) => { release = free; }) };
    });
    await publisher.publish(b as never);
    await entered;
    let listed: Listed[] = [];
    await until("the broker lists the consumer's connection", async () => (listed = await connectionsNamed(name)).length === 1);
    const removed = await fetch(`${process.env.RABBITMQ_MANAGEMENT_URL}/api/connections/${encodeURIComponent(listed[0].name)}`, { method: "DELETE", headers: { authorization } });
    assert.equal(removed.status, 204);
    await until("the consumer notices the closed connection", () => closed >= 1);
    release();

    // 3. Consumption resumes with exactly one consumer, and later events are handled.
    await until("a new consumer is on the queue", async () => starts === 2 && (await consumers()) === 1);
    const c = event();
    await publisher.publish(c as never);
    await until("an event after the reconnect is handled", () => handled.includes(c.event_id));
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.deepEqual([starts, await consumers()], [2, 1]);
    assert.ok(handled.includes(b.event_id));
    assert.deepEqual(rejections, []);
    assert.deepEqual(errors, []);

    // 3b. The broker closes the channel alone (a lookup of a queue that does not exist is answered with a
    //     channel close). The connection behind it is closed too, and one new consumer takes over.
    const closedBefore = closed;
    await consumerChannel.checkQueue(`missing-${run}`).then(() => assert.fail("the lookup should fail"), () => undefined);
    await until("the consumer notices the closed channel", () => closed === closedBefore + 1);
    await until("a new consumer is on the queue after the channel close", async () => starts === 3 && (await consumers()) === 1);
    const d = event();
    await publisher.publish(d as never);
    await until("an event after the channel close is handled", () => handled.includes(d.event_id));
    // The management listing is refreshed every few seconds: the old connection would still be listed if it were open.
    await new Promise((resolve) => setTimeout(resolve, 8000));
    assert.equal((await connectionsNamed(name)).length, 1, "exactly one connection of the consumer is open");
    assert.deepEqual([starts, await consumers(), rejections.length, errors.length], [3, 1, 0, 0]);

    // 4. Stop closes the consumer.
    await stop();
    stop = null;
    await until("the consumer has left the queue", async () => (await consumers()) === 0);

    // 5. Stop during a connection attempt waits for it and closes what it produced.
    const before = starts;
    const stopEarly = keepConsumer(start(600), (err) => errors.push(err.message), 100);
    await until("the attempt has begun", () => starts === before + 1);
    await stopEarly();
    await new Promise((resolve) => setTimeout(resolve, 800));
    assert.deepEqual([starts, await consumers()], [before + 1, 0]);

    // 6. A start that fails at a declaration (the queue exists with other arguments) leaves no connection behind.
    const clash = `competition-service.inbox.test-clash-${run}`;
    const clashName = `test clash ${run}`;
    await admin.assertQueue(clash, { durable: true });
    for (let i = 0; i < 3; i++) {
      await assert.rejects(startConsumer({ queue: clash, connectionName: clashName, bindings: [], handlers: {}, maxDeliveries: 5 }));
    }
    // The management listing is refreshed every few seconds: a connection left open would be listed by then.
    await new Promise((resolve) => setTimeout(resolve, 8000));
    assert.deepEqual(await connectionsNamed(clashName), []);
    await admin.deleteQueue(clash).catch(() => undefined);
    await admin.deleteQueue(`${clash}.dlq`).catch(() => undefined);
    assert.deepEqual(rejections, []);
  } finally {
    await stop?.().catch(() => undefined);
    process.off("unhandledRejection", onRejection);
    await publisher.close();
    for (const queue of [inbox, `${inbox}.dlq`]) await admin.deleteQueue(queue).catch(() => undefined);
    await connection.close().catch(() => undefined);
    if (savedTtl === undefined) delete process.env.EVENT_DEDUP_TTL_SECONDS; else process.env.EVENT_DEDUP_TTL_SECONDS = savedTtl;
  }
});

test("payment delivery, real producer to real consumer (PostgreSQL and RabbitMQ): contract-service records and publishes from its outbox, competition-service applies once; an unroutable event is not confirmed away; a publisher that dies after the broker's confirmation publishes again; a lost event is found by reconciliation and delivered again; an unknown command outcome is read, not replayed", async () => {
  // A check that cannot run is a failure, not a pass.
  assert.ok(process.env.RABBITMQ_URL, "RABBITMQ_URL is required: this test needs a real broker");
  assert.ok(process.env.CONTRACT_DATABASE_URL, "CONTRACT_DATABASE_URL is required: this test needs the contract-service database");
  // contract-service's own pool on its own database; this service keeps its pool on its own.
  const ownUrl = process.env.DATABASE_URL;
  getPool();
  process.env.DATABASE_URL = process.env.CONTRACT_DATABASE_URL;
  const contractPool = contractDb.getPool();
  process.env.DATABASE_URL = ownUrl;
  assert.notEqual((await contractPool.query("SELECT current_database() AS d")).rows[0].d, (await getPool().query("SELECT current_database() AS d")).rows[0].d);
  {
    // The payment tables refuse TRUNCATE (V4). Only the test database is emptied, by its superuser.
    const db = await contractPool.connect();
    try {
      await db.query("BEGIN");
      await db.query("SET LOCAL session_replication_role = replica");
      await db.query("TRUNCATE payment_confirmation_withdrawal, payment_confirmation, outbox_message");
      await db.query("COMMIT");
    } finally {
      db.release();
    }
  }

  await fresh(tehran("2026-11-01"));
  const bidder = actor();
  const when = tehran("2026-11-12", "10:00:00.000");
  const opportunityId = await runToEnd({ organizer: randomUUID(), bidder, amount: 60_000, endMs: when - 2 * HOUR });
  await close(opportunityId, bidder, when - HOUR);
  const [organizerInvoice, participantInvoice] = await invoicesOf(opportunityId);

  // SIMULATED: the two service-to-service reads are direct database reads here. Their HTTP routes and
  // audiences do not exist yet. Everything else is the real code of both services.
  setInvoiceReadPort({
    invoice: async (id) => {
      const row = (await query<{ invoice_id: string; allocation_id: string; liable_party_id: string; amount: string; currency: string; status: string }>(
        "SELECT invoice_id, allocation_id, liable_party_id, fee_amount_irr::text AS amount, currency, status FROM invoice WHERE invoice_id = $1", [id],
      ))[0];
      return row ? { invoiceId: row.invoice_id, allocationId: row.allocation_id, liablePartyId: row.liable_party_id, amount: row.amount, currency: row.currency, status: row.status } : null;
    },
  });
  setPaymentRecordSource({ page: (input) => listPaymentRecords(input) });
  const period = { from: iso(Date.now() - HOUR), before: iso(Date.now() + HOUR) };
  const outbox = async () => (await contractPool.query("SELECT event_id, event_type, status, attempt_count, last_error FROM outbox_message WHERE event_type <> 'test.order' ORDER BY created_at, outbox_id")).rows as Array<{ event_id: string; event_type: string; status: string; attempt_count: number; last_error: string | null }>;

  const inbox = `competition-service.inbox.test-${randomUUID()}`;
  const parking = heldPaymentEvents(inbox).queue;
  const saved = { sw: process.env.FINANCIAL_PAYMENT_EVENTS_ENABLED, ttl: process.env.EVENT_DEDUP_TTL_SECONDS };
  process.env.EVENT_DEDUP_TTL_SECONDS = "600";
  process.env.FINANCIAL_PAYMENT_EVENTS_ENABLED = "true";
  const failures: unknown[] = [];
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const connection = await require("amqplib").connect(process.env.RABBITMQ_URL);
  const admin = await connection.createChannel();
  const until = async (what: string, check: () => Promise<boolean>) => {
    for (let i = 0; i < 300; i++) {
      if (await check()) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.fail(`timed out waiting for: ${what}`);
  };
  const reports: Array<Record<string, unknown>> = [];
  let broken = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let producer: any = null;
  const pass = (publish = producer.publish) => publishOnce(publish, () => { broken++; }, (event, extra) => reports.push({ event, ...extra }));
  let stopConsumer: (() => Promise<void>) | null = null;
  const savedQueues = process.env.FINANCIAL_PAYMENT_REQUIRED_QUEUES;
  try {
    // 0. The publisher does not start without the list of queues that must exist, nor while one of them is missing.
    delete process.env.FINANCIAL_PAYMENT_REQUIRED_QUEUES;
    await assert.rejects(contractAmqp.createPublisher(), /FINANCIAL_PAYMENT_REQUIRED_QUEUES is not configured/);
    process.env.FINANCIAL_PAYMENT_REQUIRED_QUEUES = `${inbox}, ${parking}`;
    await assert.rejects(contractAmqp.createPublisher(), /EVENT_QUEUE_MISSING/);
    {
      // The consumer of competition-service as workers.ts starts it, switch on: durable queues and bindings exist before anything is published.
      const handlers = eventHandlers();
      stopConsumer = await startConsumer({
        queue: inbox, bindings: Object.keys(handlers), handlers, held: heldPaymentEvents(inbox), appliedByOwnRecord: PAYMENT_EVENT_KEYS, maxDeliveries: 5,
        onFailure: (failure) => failures.push(failure),
      });
      for (const queue of [inbox, parking, `${inbox}.dlq`]) await admin.checkQueue(queue);
    }
    producer = await contractAmqp.createPublisher();

    // 1. An event for which no queue is bound is returned by the broker: the publish fails, nothing is confirmed away.
    const orphan = { event_id: randomUUID(), event_type: `test.unroutable.${randomUUID()}`, timestamp: iso(Date.now()), aggregate_id: randomUUID(), actor_id: "system", anonymous_alias: null, correlation_id: null, schema_version: 1, payload: {} };
    await assert.rejects(producer.publish(orphan), /EVENT_UNROUTABLE/);
    const probe = `test.unroutable.probe-${randomUUID()}`;
    await admin.assertQueue(probe, { durable: false, autoDelete: true });
    await admin.bindQueue(probe, "hamsu.domain", orphan.event_type);
    await producer.publish(orphan);
    assert.equal((await admin.checkQueue(probe)).messageCount, 1);
    await admin.deleteQueue(probe);

    // 3. The real command of contract-service; its event leaves through the outbox and is applied.
    const firstRequest = randomUUID();
    const first = await confirmPayment({ requestId: firstRequest, invoiceId: participantInvoice.invoice_id, paidAt: iso(when), actorId: "operator-test" } as never);
    assert.deepEqual((await outbox()).map((o) => [o.event_type, o.status]), [["payment.confirmed", "pending"]]);
    assert.equal(await count("invoice_settlement"), 0, "nothing reaches the consumer before the outbox is published");
    // An event that cannot be routed holds back its own invoice only: the other invoice's event is published in the same pass.
    const second = await confirmPayment({ requestId: randomUUID(), invoiceId: organizerInvoice.invoice_id, paidAt: iso(when), actorId: "operator-test" } as never);
    assert.equal(await pass(async (envelope) => {
      if (envelope.aggregate_id === participantInvoice.invoice_id) throw new Error("EVENT_UNROUTABLE: no queue is bound (test)");
      await producer.publish(envelope);
    }), 1);
    await until("the other invoice's confirmation is applied", async () => (await count("invoice_settlement")) === 1);
    assert.deepEqual(await settledAt(organizerInvoice.invoice_id), ["settled", second.confirmedAt]);
    assert.deepEqual(await settledAt(participantInvoice.invoice_id), ["issued", null]);
    const held = await outbox();
    assert.deepEqual(held.map((o) => o.status), ["pending", "published"]);
    assert.match(String(held[0].last_error), /^EVENT_UNROUTABLE/);
    assert.deepEqual([reports.length, reports[0]?.event, reports[0]?.eventId, broken], [1, "payment_event_unroutable", held[0].event_id, 0]);

    // Held invoices do not fill the batch: with a batch of one, the event that was refused as unroutable
    // is not chosen before a later event of another invoice.
    assert.equal(await publishPending(async () => { throw new Error("EVENT_UNROUTABLE: no queue is bound (test)"); }, 1), 0);
    assert.deepEqual((await outbox()).map((o) => [o.status, o.attempt_count]), [["pending", 2], ["published", 1]]);
    const third = await contractPool.query(
      `INSERT INTO outbox_message (outbox_id, event_id, aggregate_id, event_type, schema_version, payload, headers, status, created_at)
       SELECT gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'test.order', 1, '{}'::jsonb, headers, 'pending', clock_timestamp() FROM outbox_message LIMIT 1
       RETURNING event_id`,
    );
    const chosen: string[] = [];
    assert.equal(await publishPending(async (envelope) => { chosen.push(envelope.event_id); }, 1), 1);
    assert.deepEqual(chosen, [third.rows[0].event_id]);

    // 4. The publisher dies after the broker confirmed and before the row was marked: the row stays pending and
    //    is published again with the same event id; the consumer applies it once.
    assert.equal(await pass(async (envelope) => { await producer.publish(envelope); throw new Error("the process ended before the row was marked"); }), 0);
    assert.deepEqual((await outbox()).map((o) => o.status), ["pending", "published"]);
    await until("the first copy is applied", async () => (await count("invoice_settlement")) === 2);
    assert.equal(await pass(), 1);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.deepEqual([await count("invoice_settlement"), (await entries()).length], [2, 2]);
    assert.deepEqual(await settledAt(participantInvoice.invoice_id), ["settled", first.confirmedAt]);
    assert.equal((await reconcilePaymentRecords(getPool(), period)).consistent, true);

    // 5. A withdrawal whose event is lost after it was marked published. Nothing arrives; the reconciliation
    //    against the owner's records names it; the owner delivers it again; then both sides agree.
    const withdrawal = await withdrawPaymentConfirmation({ requestId: randomUUID(), paymentConfirmationId: first.paymentConfirmationId, reason: "test: wrong invoice", actorId: "operator-test" } as never);
    const lost = (await outbox())[2];
    assert.equal(lost.event_type, "payment.confirmation_withdrawn");
    await contractPool.query("UPDATE outbox_message SET status = 'published', published_at = clock_timestamp() WHERE event_id = $1", [lost.event_id]);
    assert.equal(await pass(), 0);
    const gap = await reconcilePaymentRecords(getPool(), period);
    assert.equal(gap.consistent, false);
    assert.deepEqual(gap.withdrawalsNotApplied, [{
      paymentConfirmationId: first.paymentConfirmationId, invoiceId: participantInvoice.invoice_id, withdrawalId: withdrawal.withdrawalId,
      eventId: lost.event_id, eventPublished: true,
    }]);
    assert.deepEqual([gap.sourceConfirmations, gap.confirmationsNotApplied, gap.differing, gap.unknownToSource], [2, [], [], []]);
    assert.equal(await count("volume_correction"), 0, "the reconciliation applied nothing itself");
    assert.equal(await resendPaymentEvents([lost.event_id]), 1);
    assert.equal(await pass(), 1);
    await until("the withdrawal is applied", async () => (await count("volume_correction")) === 1);
    assert.notEqual((await settledAt(participantInvoice.invoice_id))[0], "settled");
    assert.equal((await reconcilePaymentRecords(getPool(), period)).consistent, true);
    // Delivered once more: the consumer has the fact and writes nothing.
    assert.equal(await resendPaymentEvents([lost.event_id, (await outbox())[0].event_id]), 2);
    // Both belong to one invoice: a pass takes the oldest pending event of an invoice, the next pass the following one.
    assert.deepEqual([await pass(), await pass()], [1, 1]);
    await new Promise((resolve) => setTimeout(resolve, 800));
    assert.deepEqual([await count("invoice_settlement"), await count("volume_correction")], [2, 1]);

    // 6. A record this service holds that its owner does not know is reported, not removed.
    await recordPaymentConfirmation({
      paymentConfirmationId: randomUUID(), invoiceId: participantInvoice.invoice_id, allocationId: participantInvoice.allocation_id,
      tradingPartyId: participantInvoice.liable_party_id, amountIrr: participantInvoice.fee, currency: "IRR",
      confirmedAt: iso(Date.now() - 5000), paidAt: iso(when), fullySettled: true, eventId: randomUUID(),
    } as never);
    const foreign = await reconcilePaymentRecords(getPool(), period);
    assert.deepEqual([foreign.consistent, foreign.unknownToSource.length], [false, 1]);

    // 7. After an unknown outcome the command is not sent again: its request id is read.
    assert.deepEqual(await commandOutcome(firstRequest), { kind: "confirmation", paymentConfirmationId: first.paymentConfirmationId, invoiceId: participantInvoice.invoice_id, recordedAt: first.confirmedAt });
    assert.equal(await commandOutcome(randomUUID()), null);
    assert.equal((await contractPool.query("SELECT count(*)::int AS n FROM payment_confirmation")).rows[0].n, 2);

    // 8. Without the read of the owner's records the reconciliation refuses; it never reports agreement.
    setPaymentRecordSource(null);
    await assert.rejects(reconcilePaymentRecords(getPool(), period), (err: unknown) => err instanceof DomainError && err.code === "CONFIRMATION_SOURCE_UNAVAILABLE");
    // The one broken connection is the publisher of step 4, which ended after the broker's confirmation.
    assert.deepEqual([failures, broken, reports.length], [[], 1, 1]);

    // 9. A refused payment event is reported once, however often it is delivered: the same event with an amount
    //    that disagrees with the invoice, three times.
    const disagreeing = paymentEvent({
      payment_confirmation_id: randomUUID(), invoice_id: organizerInvoice.invoice_id, allocation_id: organizerInvoice.allocation_id,
      trading_party_id: organizerInvoice.liable_party_id, amount: "1", currency: "IRR",
      paid_at: iso(when), confirmed_at: iso(Date.now() - 5000), fully_settled: true, causation_id: randomUUID(),
    });
    const conflictsBefore = (await events("fee.settlement_conflict", organizerInvoice.invoice_id)).length;
    for (let i = 0; i < 3; i++) await onPaymentConfirmed(disagreeing as never);
    assert.equal((await events("fee.settlement_conflict", organizerInvoice.invoice_id)).length, conflictsBefore + 1);
  } finally {
    setPaymentRecordSource(null);
    setInvoiceReadPort(null);
    await stopConsumer?.().catch(() => undefined);
    await producer?.close();
    for (const queue of [inbox, `${inbox}.dlq`, parking]) await admin.deleteQueue(queue).catch(() => undefined);
    await connection.close().catch(() => undefined);
    await contractDb.closePool();
    if (savedQueues === undefined) delete process.env.FINANCIAL_PAYMENT_REQUIRED_QUEUES; else process.env.FINANCIAL_PAYMENT_REQUIRED_QUEUES = savedQueues;
    for (const [name, value] of [["FINANCIAL_PAYMENT_EVENTS_ENABLED", saved.sw], ["EVENT_DEDUP_TTL_SECONDS", saved.ttl]] as const) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});
