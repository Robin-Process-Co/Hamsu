import assert from "node:assert/strict";
import {
  ALLOCATION_RESUME_JOB, confirmAllocation, declineAllocation, END_JOB, finalizeAllocation, RESERVATION_JOB,
  runAllocationResume, runCompetitionEnd, runReservationExpiry,
} from "../../src/competition/closure";
import { onOpportunityCancelled } from "../../src/competition/events";
import { submitOffer } from "../../src/competition/offers";
import { listAllocations, listMyInvoices } from "../../src/competition/queries";
import { query } from "../../src/infra/db";
import { DomainError } from "../../src/infra/errors";
import type { Actor } from "../../src/infra/identity";
import { test } from "../harness";
import { actor, at, count, DEFAULT_CONFIG, END, events, lease, offerBody, publish, resetDb, setConfig, START } from "./helpers";

const MID = START + 60_000;
const HOUR = 3_600_000;
process.env.ALLOCATION_HOLD_RETRY_SECONDS = "60";

/** Publishes, submits `offers` (price, quantity, extra) in order and returns the bidders. */
async function competition(
  overrides: Record<string, unknown>,
  offers: Array<[string, string, Record<string, unknown>?]>,
  config: Record<string, unknown> = DEFAULT_CONFIG,
) {
  await resetDb();
  await setConfig(config);
  const published = await publish(overrides);
  const bidders: Actor[] = [];
  for (const [i, [price, quantity, extra]] of offers.entries()) {
    const bidder = actor();
    bidders.push(bidder);
    const result = await submitOffer(bidder, offerBody(published.opportunityId, price, quantity, extra ?? {}), at(MID + i));
    assert.equal((result.body as { status?: string }).status, "accepted", JSON.stringify(result.body));
  }
  return { ...published, bidders };
}
const end = async (opportunityId: string, ms = END) => runCompetitionEnd(await lease(END_JOB, opportunityId), "w1", at(ms));
const allocations = (opportunityId: string) =>
  query<{ allocation_id: string; participant_party_id: string; accepted_quantity: string; status: string; is_reserve_invitation: boolean; rank_at_selection: number }>(
    `SELECT allocation_id, participant_party_id, accepted_quantity::text, status, is_reserve_invitation, rank_at_selection
       FROM allocation WHERE opportunity_id = $1 ORDER BY created_at, rank_at_selection`,
    [opportunityId],
  );
const outcome = async (opportunityId: string) =>
  (await query<{ phase: string; outcome: string | null; outcome_reason: string | null; finalization_hold_reason: string | null; remainder_requested_quantity: string | null }>(
    "SELECT phase, outcome, outcome_reason, finalization_hold_reason, remainder_requested_quantity::text FROM competition_opportunity WHERE opportunity_id = $1",
    [opportunityId],
  ))[0];

test("end of competition: closure record, rank-order allocation, one invoice per liable party (D-008, D-109)", async () => {
  const c = await competition({}, [["1300", "60"], ["1200", "30"], ["1100", "40"]]);
  await end(c.opportunityId);
  const rows = await allocations(c.opportunityId);
  assert.deepEqual(rows.map((r) => [r.rank_at_selection, r.accepted_quantity, r.status]), [[1, "60", "provisional"], [2, "30", "provisional"], [3, "10", "provisional"]]);
  assert.equal(await count("competition_closure_record"), 1);
  await assert.rejects(query("UPDATE competition_closure_record SET rule_version = 'x'"), /append-only/);

  const invoices = await query<{ liable_side: string; liable_party_id: string; fee_basis_amount: string; fee_amount_irr: string; status: string }>(
    `SELECT i.liable_side, i.liable_party_id, i.fee_basis_amount::text, i.fee_amount_irr::text, i.status
       FROM invoice i JOIN allocation a USING (allocation_id) ORDER BY a.rank_at_selection, i.liable_side`,
  );
  assert.equal(invoices.length, 6);
  // Each winner pays on its own price: 60 × 1300 = 78000 → 1% = 780.
  assert.deepEqual(invoices.slice(0, 2).map((i) => [i.liable_side, i.fee_basis_amount, i.fee_amount_irr, i.status]), [
    ["organizer", "78000", "780", "issued"], ["winning_participant", "78000", "780", "issued"],
  ]);
  assert.equal(invoices[0].liable_party_id, c.organizerPartyId);
  assert.equal(invoices[1].liable_party_id, c.bidders[0].partyId);
  assert.equal((await events("allocation.created")).length, 3);
  assert.equal((await events("fee.invoice_issued")).length, 6);
  assert.equal((await events("competition.allocation_started")).length, 1);
  assert.deepEqual(await outcome(c.opportunityId).then((o) => [o.phase, o.outcome]), ["closed", "allocating"]);

  // Each party sees only its own invoice.
  const mine = await listMyInvoices(c.bidders[0].partyId, { limit: 10, cursor: undefined });
  assert.deepEqual(mine.items.map((i) => [i.liableSide, i.feeAmount]), [["winning_participant", "780"]]);
  assert.equal((await listMyInvoices(c.organizerPartyId, { limit: 10, cursor: undefined })).items.length, 3);
});

test("end of competition is applied once: a repeated end job changes nothing", async () => {
  const c = await competition({}, [["1300", "60"]]);
  await end(c.opportunityId);
  await query(
    `INSERT INTO scheduled_job (job_id, job_type, aggregate_id, run_at, status, created_at, updated_at)
     VALUES (gen_random_uuid(), $1, $2, clock_timestamp(), 'pending', clock_timestamp(), clock_timestamp())`,
    [END_JOB, c.opportunityId],
  );
  await end(c.opportunityId);
  assert.equal(await count("allocation"), 1);
  assert.equal(await count("invoice"), 2);
  assert.equal(await count("competition_closure_record"), 1);
  await assert.rejects(
    query(
      `INSERT INTO invoice (invoice_id, allocation_id, liable_party_id, liable_side, opportunity_id, fee_basis_amount,
                            fee_amount_irr, fee_rate_percent, tariff_model, tariff_config_version_id, status, issued_at, updated_at)
       SELECT gen_random_uuid(), allocation_id, liable_party_id, liable_side, opportunity_id, 1, 1, 1, 'fixed',
              gen_random_uuid(), 'issued', clock_timestamp(), clock_timestamp() FROM invoice LIMIT 1`,
    ),
    /duplicate key/,
  );
});

test("the end job cannot run before the scheduled end and nothing extends it (D-025)", async () => {
  const c = await competition({}, [["1300", "60"]]);
  const job = await lease(END_JOB, c.opportunityId);
  await assert.rejects(runCompetitionEnd(job, "w1", at(END - 1)), /before the scheduled end/);
  assert.equal((await outcome(c.opportunityId)).phase, "open");
  await runCompetitionEnd(job, "w1", at(END));
  assert.equal((await outcome(c.opportunityId)).phase, "closed");
  const late = await submitOffer(actor(), offerBody(c.opportunityId, "1500", "20"), at(END - 1));
  assert.equal((late.body as { reason: string }).reason, "WINDOW_CLOSED");
});

test("allocation and invoices are one transaction: an invoice failure leaves no allocation", async () => {
  const c = await competition({}, [["1300", "60"]]);
  await query(`CREATE FUNCTION t14_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'invoice store failed'; END $$`);
  await query("CREATE TRIGGER t14_fail_trg BEFORE INSERT ON invoice FOR EACH ROW EXECUTE FUNCTION t14_fail()");
  try {
    const job = await lease(END_JOB, c.opportunityId);
    await assert.rejects(runCompetitionEnd(job, "w1", at(END)), /invoice store failed/);
    assert.equal(await count("allocation"), 0);
    assert.equal(await count("competition_closure_record"), 0);
    assert.equal(await count("outbox_message WHERE event_type LIKE 'allocation.%' OR event_type LIKE 'competition.%'"), 0);
    assert.equal((await outcome(c.opportunityId)).phase, "open");
    await query("DROP TRIGGER t14_fail_trg ON invoice");
    await runCompetitionEnd(job, "w1", at(END));
    assert.equal(await count("allocation"), 1);
    assert.equal(await count("invoice"), 2);
  } finally {
    await query("DROP TRIGGER IF EXISTS t14_fail_trg ON invoice");
    await query("DROP FUNCTION IF EXISTS t14_fail()");
  }
});

test("no valid offer and minimum total not met close without winner, allocation or fee", async () => {
  const empty = await competition({}, []);
  await end(empty.opportunityId);
  assert.deepEqual(await outcome(empty.opportunityId).then((o) => [o.outcome, o.outcome_reason]), ["closed_no_winner", "no_valid_offer"]);
  assert.equal((await events("competition.allocation_started")).length, 0);

  const low = await competition({ min_total_allocation: "80" }, [["1300", "40"], ["1200", "20"]]);
  await end(low.opportunityId);
  assert.deepEqual(await outcome(low.opportunityId).then((o) => [o.outcome, o.outcome_reason]), ["closed_no_winner", "minimum_total_not_met"]);
  assert.equal(await count("allocation"), 0);
  assert.equal(await count("invoice"), 0);
  assert.deepEqual((await events("competition.closed_no_winner")).map((e) => e.reason), ["minimum_total_not_met"]);
});

test("indivisible: the whole quantity goes to rank one; tender ranks the lowest price first", async () => {
  const c = await competition(
    { competition_mode: "tender", divisible: false, qmin: "100" },
    [["900", "100"], ["800", "100"], ["850", "100"]],
  );
  await end(c.opportunityId);
  const rows = await allocations(c.opportunityId);
  assert.deepEqual(rows.map((r) => [r.participant_party_id, r.accepted_quantity]), [[c.bidders[1].partyId, "100"]]);
});

test("Tiered tariff without inputs holds the allocation; Fixed is never substituted", async () => {
  const c = await competition({}, [["1300", "60"]], { ...DEFAULT_CONFIG, "fees.tariff_model": "tiered" });
  await end(c.opportunityId);
  assert.equal(await count("allocation"), 0);
  assert.equal(await count("invoice"), 0);
  assert.deepEqual(await outcome(c.opportunityId).then((o) => [o.outcome, o.finalization_hold_reason]), ["allocating", "tiered_tariff_inputs_unavailable"]);
  assert.equal(await count("competition_closure_record"), 1); // results are preserved

  process.env.ALLOCATION_HOLD_RETRY_SECONDS = "60";
  await runAllocationResume(await lease(ALLOCATION_RESUME_JOB, c.opportunityId), "w1", at(END + 60_000));
  assert.equal(await count("allocation"), 0);
  await setConfig({ "fees.tariff_model": "fixed" });
  await runAllocationResume(await lease(ALLOCATION_RESUME_JOB, c.opportunityId), "w1", at(END + 120_000));
  assert.equal(await count("allocation"), 1);
  assert.equal(await count("invoice"), 2);
  assert.equal((await outcome(c.opportunityId)).finalization_hold_reason, null);
  assert.equal((await events("competition.allocation_started")).length, 1);
});

test("missing fee or deadline configuration and a non-IRR fee basis hold instead of guessing", async () => {
  process.env.ALLOCATION_HOLD_RETRY_SECONDS = "60";
  const noFee = await competition({}, [["1300", "60"]], { "allocation.response_deadline_hours": 24, "fees.tariff_model": "fixed" });
  await end(noFee.opportunityId);
  assert.equal((await outcome(noFee.opportunityId)).finalization_hold_reason, "tariff_configuration_unavailable");
  const usd = await competition({ transaction_currency: "USD" }, [["1300", "60"]]);
  await end(usd.opportunityId);
  assert.equal((await outcome(usd.opportunityId)).finalization_hold_reason, "fee_fx_rate_unavailable");
  assert.equal(await count("invoice"), 0);
});

test("configured fee rate and deadlines are used and recorded with their configuration version", async () => {
  const c = await competition({}, [["1300", "60"]], { ...DEFAULT_CONFIG, "fees.fixed_percent": "2.5", "allocation.response_deadline_hours": 6 });
  await end(c.opportunityId);
  const invoice = await query<{ fee_amount_irr: string; fee_rate_percent: string; tariff_config_version_id: string }>(
    "SELECT fee_amount_irr::text, fee_rate_percent::text, tariff_config_version_id FROM invoice LIMIT 1",
  );
  assert.deepEqual([invoice[0].fee_amount_irr, invoice[0].fee_rate_percent], ["1950", "2.5"]);
  const version = await query<{ config_version_id: string }>("SELECT config_version_id FROM config_local_read_model WHERE setting_key = 'fees.fixed_percent'");
  assert.equal(invoice[0].tariff_config_version_id, version[0].config_version_id);
  const row = await query<{ reservation_expires_at: Date }>("SELECT reservation_expires_at FROM allocation");
  assert.equal(row[0].reservation_expires_at.getTime(), END + 6 * HOUR);
});

test("reservation: confirm starts the signature deadline; finalization closes the competition (D-038, D-006)", async () => {
  const c = await competition({}, [["1300", "100"]]);
  await end(c.opportunityId);
  const [row] = await allocations(c.opportunityId);
  const foreign = await confirmAllocation(actor(), c.opportunityId, row.allocation_id, at(END + HOUR)).then(() => "ok", (e: DomainError) => e.code);
  assert.equal(foreign, "NOT_FOUND");
  assert.equal(await finalizeAllocation(c.opportunityId, row.allocation_id, at(END + HOUR)), false); // not confirmed yet
  const confirmed = await confirmAllocation(c.bidders[0], c.opportunityId, row.allocation_id, at(END + HOUR));
  assert.equal(confirmed.signatureDeadline, new Date(END + 25 * HOUR).toISOString());
  assert.equal((await allocations(c.opportunityId))[0].status, "provisional"); // confirmation is not finalization
  assert.equal(await finalizeAllocation(c.opportunityId, row.allocation_id, at(END + 2 * HOUR)), true);
  assert.equal(await finalizeAllocation(c.opportunityId, row.allocation_id, at(END + 2 * HOUR)), false);
  // Decision D-151: the event names the one counterparty that may be shown delivery details.
  const finalized = await events("allocation.finalized");
  assert.deepEqual([finalized.length, finalized[0].participant_party_id], [1, c.bidders[0].partyId]);
  assert.deepEqual(await outcome(c.opportunityId).then((o) => [o.outcome, o.remainder_requested_quantity]), ["closed_allocated", null]);
  assert.equal((await events("competition.closed_allocated")).length, 1);
  assert.equal(await count("scheduled_job WHERE job_type = $1 AND status = 'pending'", [RESERVATION_JOB]), 0);
});

test("reserves D-039: expiry and decline release the quantity to the next rank, one after another", async () => {
  const c = await competition({}, [["1400", "100"], ["1300", "100"], ["1200", "100"]]);
  await end(c.opportunityId);
  let rows = await allocations(c.opportunityId);
  assert.equal(rows.length, 1);

  // A stale expiry job (deadline moved by confirmation) does nothing.
  const expiry = await lease(RESERVATION_JOB, c.opportunityId);
  await assert.rejects(runReservationExpiry({ ...expiry }, "w1", at(END + 24 * HOUR - 1)).then(() => { throw new Error("not due"); }), /not due/);
  assert.equal((await allocations(c.opportunityId))[0].status, "provisional");

  // Response deadline passes: rank 1 is released, rank 2 is invited automatically.
  await query(
    `INSERT INTO scheduled_job (job_id, job_type, aggregate_id, payload, run_at, status, created_at, updated_at)
     VALUES (gen_random_uuid(), $1, $2, $3::jsonb, clock_timestamp(), 'pending', clock_timestamp(), clock_timestamp())`,
    [RESERVATION_JOB, c.opportunityId, JSON.stringify(expiry.payload)],
  );
  await runReservationExpiry(await lease(RESERVATION_JOB, c.opportunityId, "w1", { allocation_id: rows[0].allocation_id }), "w1", at(END + 24 * HOUR));
  rows = await allocations(c.opportunityId);
  assert.deepEqual(rows.map((r) => [r.rank_at_selection, r.status, r.is_reserve_invitation]), [[1, "released", false], [2, "provisional", true]]);
  assert.equal((await events("reserve.invited")).length, 1);
  assert.equal(await count("invoice"), 4); // the released allocation's invoices are not voided or recreated
  assert.equal(await count("invoice WHERE status <> 'issued'"), 0);

  // Rank 2 declines: rank 3 is invited.
  await declineAllocation(c.bidders[1], c.opportunityId, rows[1].allocation_id, at(END + 25 * HOUR));
  rows = await allocations(c.opportunityId);
  assert.deepEqual(rows.map((r) => [r.rank_at_selection, r.status]), [[1, "released"], [2, "released"], [3, "provisional"]]);

  // Rank 3 expires too: reserves are exhausted and nothing was finalized.
  await runReservationExpiry(await lease(RESERVATION_JOB, c.opportunityId, "w1", { allocation_id: rows[2].allocation_id }), "w1", at(END + 49 * HOUR));
  assert.deepEqual(await outcome(c.opportunityId).then((o) => [o.outcome, o.outcome_reason]), ["closed_no_winner", "reserves_exhausted"]);
  assert.equal((await events("reserve.expired")).length, 1);
  const view = await listAllocations(c.opportunityId, c.bidders[0].partyId);
  assert.deepEqual(view.items.map((i) => [i.status, i.mine]), [["released", true]]);
});

test("reserves never take quantity from a live allocation and respect the released quantity", async () => {
  const c = await competition({}, [["1400", "60"], ["1300", "40"], ["1200", "50", { allOrNothing: true }], ["1100", "30"]]);
  await end(c.opportunityId);
  let rows = await allocations(c.opportunityId);
  assert.deepEqual(rows.map((r) => r.accepted_quantity), ["60", "40"]);
  await declineAllocation(c.bidders[1], c.opportunityId, rows[1].allocation_id, at(END + HOUR));
  rows = await allocations(c.opportunityId);
  // 40 is free: the all-or-nothing 50 cannot be met and is passed over; rank 4 takes 30.
  assert.deepEqual(rows.map((r) => [r.rank_at_selection, r.accepted_quantity, r.status]), [[1, "60", "provisional"], [2, "40", "released"], [4, "30", "provisional"]]);
});

test("Automatic Extension: one remainder request after finalization, never from a remainder (D-009, D-010)", async () => {
  const run = async (overrides: Record<string, unknown>) => {
    const c = await competition(overrides, [["1300", "60"]]);
    await end(c.opportunityId);
    const [row] = await allocations(c.opportunityId);
    await confirmAllocation(c.bidders[0], c.opportunityId, row.allocation_id, at(END + HOUR));
    await finalizeAllocation(c.opportunityId, row.allocation_id, at(END + 2 * HOUR));
    return { state: await outcome(c.opportunityId), requested: await events("competition.remainder_requested") };
  };
  const enabled = await run({ automatic_extension_enabled: true });
  assert.deepEqual([enabled.state.outcome, enabled.state.remainder_requested_quantity], ["closed_allocated", "40"]);
  assert.deepEqual(enabled.requested.map((e) => e.remaining_quantity), ["40"]);
  const disabled = await run({ automatic_extension_enabled: false });
  assert.equal(disabled.requested.length, 0);
  const remainder = await run({ is_remainder: true, automatic_extension_enabled: false });
  assert.equal(remainder.requested.length, 0);
  await assert.rejects(publish({ is_remainder: true, automatic_extension_enabled: true }), /competition_opportunity_no_chain/);
});

test("minimum total lost after reserves are exhausted is held, not silently closed either way", async () => {
  const c = await competition({ min_total_allocation: "80" }, [["1400", "50"], ["1300", "40"]]);
  await end(c.opportunityId);
  const rows = await allocations(c.opportunityId);
  await confirmAllocation(c.bidders[0], c.opportunityId, rows[0].allocation_id, at(END + HOUR));
  await finalizeAllocation(c.opportunityId, rows[0].allocation_id, at(END + 2 * HOUR));
  await declineAllocation(c.bidders[1], c.opportunityId, rows[1].allocation_id, at(END + 3 * HOUR));
  const state = await outcome(c.opportunityId);
  assert.deepEqual([state.outcome, state.finalization_hold_reason], ["allocating", "minimum_total_not_met_after_reserves"]);
  assert.equal((await allocations(c.opportunityId))[0].status, "finalized");
});

test("cancellation stops the competition and keeps the offer history", async () => {
  const c = await competition({}, [["1300", "60"]]);
  await onOpportunityCancelled({
    event_id: "00000000-0000-4000-8000-000000000001", event_type: "opportunity.cancelled", timestamp: "", aggregate_id: c.opportunityId,
    actor_id: null, anonymous_alias: null, correlation_id: null, schema_version: 1, payload: { opportunity_id: c.opportunityId },
  });
  assert.equal((await outcome(c.opportunityId)).phase, "cancelled");
  assert.equal(await count("offer_version"), 1);
  assert.equal(await count("scheduled_job WHERE job_type = $1 AND status = 'pending'", [END_JOB]), 0);
  const late = await submitOffer(actor(), offerBody(c.opportunityId, "1500", "20"), at(MID + 100));
  assert.equal((late.body as { reason: string }).reason, "WINDOW_CLOSED");
});
