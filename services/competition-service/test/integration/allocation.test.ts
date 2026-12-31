import assert from "node:assert/strict";
import {
  ALLOCATION_RESUME_JOB, END_JOB, RESERVATION_JOB,
  runAllocationResume, runCompetitionEnd,
} from "../../src/competition/closure";
import { runReservationExpiry } from "../../src/competition/result-confirmation";
import { confirmAsWinner, confirmSetAsOrganizer, establishAll, lapseUnconfirmed } from "./helpers";
import { configureAutoBid, runAutoBidCheck } from "../../src/competition/autobid";
import { onOpportunityCancelled } from "../../src/competition/events";
import { AUTOBID_JOB, submitOffer } from "../../src/competition/offers";
import { listMyInvoices } from "../../src/competition/invoice-reads";
import { listAllocations } from "../../src/competition/queries";
import { evaluateStaleness, stalenessOf, syncAgeSeconds, syncAlertPayload, type StalenessAlert } from "../../src/infra/config-sync";
import { query } from "../../src/infra/db";
import { DomainError } from "../../src/infra/errors";
import type { Actor } from "../../src/infra/identity";
import { test } from "../harness";
import { actor, at, BOUND_VERSION_ID, count, DEFAULT_CONFIG, END, events, feeConditions, lease, offerBody, publish, resetDb, setConfig, START } from "./helpers";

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

test("end of competition: closure record, rank-order allocation, one fee record per liable party and no invoice before establishment (D-008, D-109, D-326)", async () => {
  const c = await competition({}, [["1300", "60"], ["1200", "30"], ["1100", "40"]]);
  await end(c.opportunityId);
  const rows = await allocations(c.opportunityId);
  assert.deepEqual(rows.map((r) => [r.rank_at_selection, r.accepted_quantity, r.status]), [[1, "60", "provisional"], [2, "30", "provisional"], [3, "10", "provisional"]]);
  assert.equal(await count("competition_closure_record"), 1);
  await assert.rejects(query("UPDATE competition_closure_record SET rule_version = 'x'"), /append-only/);

  // What each side would owe is stored at selection; the invoice itself is issued at establishment (D-326).
  const invoices = await query<{ liable_side: string; liable_party_id: string; fee_basis_amount: string; fee_amount_irr: string }>(
    `SELECT i.liable_side, i.liable_party_id, i.fee_basis_amount::text, i.fee_amount_irr::text
       FROM invoice_obligation i JOIN allocation a USING (allocation_id) ORDER BY a.rank_at_selection, i.liable_side`,
  );
  assert.equal(invoices.length, 6);
  // Each winner pays on its own price: 60 × 1300 = 78000 → 1% = 780.
  assert.deepEqual(invoices.slice(0, 2).map((i) => [i.liable_side, i.fee_basis_amount, i.fee_amount_irr]), [
    ["organizer", "78000", "780"], ["winning_participant", "78000", "780"],
  ]);
  assert.equal(invoices[0].liable_party_id, c.organizerPartyId);
  assert.equal(invoices[1].liable_party_id, c.bidders[0].partyId);
  assert.equal((await events("allocation.created")).length, 3);
  assert.deepEqual([(await events("fee.invoice_issued")).length, await count("invoice")], [0, 0]);
  assert.equal((await events("competition.allocation_started")).length, 1);
  assert.deepEqual(await outcome(c.opportunityId).then((o) => [o.phase, o.outcome]), ["closed", "allocating"]);

  // Both sides confirm: every allocation is established and invoiced. Each party sees only its own invoice.
  await establishAll(c.opportunityId, END + HOUR);
  assert.equal((await events("fee.invoice_issued")).length, 6);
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
  assert.equal(await count("invoice_obligation"), 2);
  assert.equal(await count("competition_closure_record"), 1);
  await assert.rejects(
    query(
      `INSERT INTO invoice_obligation (obligation_id, allocation_id, liable_party_id, liable_side, opportunity_id, fee_basis_amount,
                                       fee_amount_irr, fee_rate_percent, tariff_model, tariff_config_version_id, recorded_at)
       SELECT gen_random_uuid(), allocation_id, liable_party_id, liable_side, opportunity_id, 1, 1, 1, 'fixed',
              gen_random_uuid(), recorded_at FROM invoice_obligation LIMIT 1`,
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

test("allocation and its fee records are one transaction: a failure to store a fee record leaves no allocation", async () => {
  const c = await competition({}, [["1300", "60"]]);
  await query(`CREATE FUNCTION t14_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fee record store failed'; END $$`);
  await query("CREATE TRIGGER t14_fail_trg BEFORE INSERT ON invoice_obligation FOR EACH ROW EXECUTE FUNCTION t14_fail()");
  try {
    const job = await lease(END_JOB, c.opportunityId);
    await assert.rejects(runCompetitionEnd(job, "w1", at(END)), /fee record store failed/);
    assert.equal(await count("allocation"), 0);
    assert.equal(await count("competition_closure_record"), 0);
    assert.equal(await count("outbox_message WHERE event_type LIKE 'allocation.%' OR event_type LIKE 'competition.%'"), 0);
    assert.equal((await outcome(c.opportunityId)).phase, "open");
    await query("DROP TRIGGER t14_fail_trg ON invoice_obligation");
    await runCompetitionEnd(job, "w1", at(END));
    assert.equal(await count("allocation"), 1);
    assert.equal(await count("invoice_obligation"), 2);
  } finally {
    await query("DROP TRIGGER IF EXISTS t14_fail_trg ON invoice_obligation");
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
  assert.deepEqual((await events("competition.closed_no_winner")).map((e) => [e.reason, e.organizer_party_id]), [["minimum_total_not_met", low.organizerPartyId]]);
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

test("bound Tiered tariff without an approved ledger history holds the allocation; Fixed is never substituted (D-155, D-159, D-169)", async () => {
  const c = await competition({ fee_conditions: feeConditions({ tariffModel: "tiered", fixedPercent: null, tieredWindowDays: 30, tieredSchedule: [{ upTo: "1000", percent: "1.0" }, { upTo: null, percent: "0.5" }] }) }, [["1300", "60"]]);
  await end(c.opportunityId);
  assert.equal(await count("allocation"), 0);
  assert.equal(await count("invoice"), 0);
  assert.deepEqual(await outcome(c.opportunityId).then((o) => [o.outcome, o.finalization_hold_reason]), ["allocating", "tiered_ledger_history_incomplete"]);
  assert.equal(await count("competition_closure_record"), 1); // results are preserved

  // A later Fixed configuration does not release an opportunity whose bound model is Tiered.
  await setConfig({ "fees.tariff_model": "fixed", "fees.fixed_percent": "1.0" });
  await runAllocationResume(await lease(ALLOCATION_RESUME_JOB, c.opportunityId), "w1", at(END + 60_000));
  assert.equal(await count("allocation"), 0);
  assert.equal((await outcome(c.opportunityId)).finalization_hold_reason, "tiered_ledger_history_incomplete");
});

test("indivisible: automatic bidding changes the price only and a reserve is invited for the whole quantity (§2.3, §5.5A, D-039)", async () => {
  const c = await competition({ divisible: false }, [["1100", "100"], ["1300", "100"], ["1200", "100"]]);
  const partial = await submitOffer(actor(), offerBody(c.opportunityId, "1400", "50"), at(MID + 10));
  assert.equal((partial.body as { reason?: string }).reason, "QUANTITY_MUST_COVER_WHOLE");
  await configureAutoBid(c.bidders[0], { opportunityId: c.opportunityId, limitPrice: "2000" }, at(MID + 1000));
  await runAutoBidCheck(await lease(AUTOBID_JOB, c.opportunityId), "w1", at(MID + 121_000));
  const versions = await query<{ unit_price: string; quantity: string }>(
    `SELECT v.unit_price::text, v.quantity::text FROM offer_version v JOIN offer o ON o.offer_id = v.offer_id
      WHERE o.participant_party_id = $1 ORDER BY v.version_no`,
    [c.bidders[0].partyId],
  );
  assert.deepEqual(versions.map((v) => [v.unit_price, v.quantity]), [["1100", "100"], ["1350", "100"]]);

  await end(c.opportunityId);
  let rows = await allocations(c.opportunityId);
  assert.deepEqual(rows.map((r) => [r.participant_party_id, r.accepted_quantity]), [[c.bidders[0].partyId, "100"]]);
  await lapseUnconfirmed(c.opportunityId, rows[0].allocation_id, END + HOUR);
  rows = await allocations(c.opportunityId);
  assert.deepEqual(
    rows.map((r) => [r.participant_party_id, r.accepted_quantity, r.status, r.is_reserve_invitation]),
    [[c.bidders[0].partyId, "100", "released", false], [c.bidders[1].partyId, "100", "provisional", true]],
  );
});

test("unbound or incomplete fee conditions and a non-IRR fee basis hold instead of guessing", async () => {
  // Published without bound fee conditions (before D-155): restricted. No offer is taken.
  await resetDb();
  const unbound = await publish({ fee_conditions: null });
  const refused = (p: Promise<unknown>) => p.then(() => "ok", (e: DomainError) => e.code);
  assert.equal(await refused(submitOffer(actor(), offerBody(unbound.opportunityId, "1300", "60"), at(MID))), "FEE_CONDITIONS_NOT_BOUND");
  assert.equal(await refused(configureAutoBid(actor(), { opportunityId: unbound.opportunityId, limitPrice: "2000" }, at(MID))), "FEE_CONDITIONS_NOT_BOUND");
  assert.equal(await count("offer_version"), 0);
  // Current configuration is never read in place of missing bound conditions.
  await setConfig({ "fees.tariff_model": "fixed", "fees.fixed_percent": "1.0", "allocation.response_deadline_hours": "24" });
  await end(unbound.opportunityId);
  // Without an offer nothing is calculated: the ordinary end without a winner.
  const empty = await outcome(unbound.opportunityId);
  assert.deepEqual([empty.outcome, empty.outcome_reason, empty.finalization_hold_reason], ["closed_no_winner", "no_valid_offer", null]);

  // An unbound competition that already holds offers and an automatic-bidding instruction,
  // from before this restriction. The guard allows no such change today.
  const legacy = await competition({}, [["1100", "40"], ["1300", "40"]]);
  await configureAutoBid(legacy.bidders[0], { opportunityId: legacy.opportunityId, limitPrice: "2000" }, at(MID + 1000));
  await query("ALTER TABLE competition_opportunity DISABLE TRIGGER USER");
  try {
    await query("UPDATE competition_opportunity SET fee_conditions = NULL, fee_config_version_id = NULL WHERE opportunity_id = $1", [legacy.opportunityId]);
  } finally {
    await query("ALTER TABLE competition_opportunity ENABLE TRIGGER USER");
  }
  await runAutoBidCheck(await lease(AUTOBID_JOB, legacy.opportunityId), "w1", at(MID + 121_000));
  assert.equal(await count("offer_version"), 2);
  assert.equal(await count("automatic_bid_instruction WHERE status = 'stopped' AND stop_reason = 'fee_conditions_not_bound'"), 1);
  // The hold needs no retry setting and schedules nothing: these conditions can never be bound.
  const retry = process.env.ALLOCATION_HOLD_RETRY_SECONDS;
  delete process.env.ALLOCATION_HOLD_RETRY_SECONDS;
  try {
    await end(legacy.opportunityId);
  } finally {
    process.env.ALLOCATION_HOLD_RETRY_SECONDS = retry;
  }
  const held = await outcome(legacy.opportunityId);
  assert.deepEqual([held.phase, held.outcome, held.finalization_hold_reason], ["closed", "allocating", "fee_conditions_not_bound"]);
  assert.equal(await count("scheduled_job WHERE job_type = $1", [ALLOCATION_RESUME_JOB]), 0);
  assert.equal(await count("allocation"), 0);
  assert.equal(await count("invoice"), 0);
  const noRate = await competition({ fee_conditions: feeConditions({ fixedPercent: null }) }, [["1300", "60"]]);
  await end(noRate.opportunityId);
  assert.equal((await outcome(noRate.opportunityId)).finalization_hold_reason, "tariff_configuration_unavailable");
  const usd = await competition({ transaction_currency: "USD" }, [["1300", "60"]]);
  await end(usd.opportunityId);
  assert.equal((await outcome(usd.opportunityId)).finalization_hold_reason, "fee_fx_rate_unavailable");
  assert.equal(await count("invoice"), 0);
});

test("bound fee rate and deadlines are used and recorded with their configuration version (D-155)", async () => {
  const c = await competition({ fee_conditions: feeConditions({ fixedPercent: "2.5", responseDeadlineHours: "6" }) }, [["1300", "60"]]);
  await end(c.opportunityId);
  const invoice = await query<{ fee_amount_irr: string; fee_rate_percent: string; tariff_config_version_id: string }>(
    "SELECT fee_amount_irr::text, fee_rate_percent::text, tariff_config_version_id FROM invoice_obligation LIMIT 1",
  );
  assert.deepEqual([invoice[0].fee_amount_irr, invoice[0].fee_rate_percent, invoice[0].tariff_config_version_id], ["1950", "2.5", BOUND_VERSION_ID]);
  const row = await query<{ reservation_expires_at: Date; deadline_config_version_id: string }>("SELECT reservation_expires_at, deadline_config_version_id FROM allocation");
  assert.equal(row[0].reservation_expires_at.getTime(), END + 6 * HOUR);
  assert.equal(row[0].deadline_config_version_id, BOUND_VERSION_ID);
});

test("configuration published later changes neither allocation, reserve replacement nor the signature deadline (D-155)", async () => {
  const c = await competition({ fee_conditions: feeConditions({ fixedPercent: "1.0", responseDeadlineHours: "24", signatureDeadlineHours: "12" }) },
    [["1400", "100"], ["1300", "100"]]);
  // Active competition: a new configuration version arrives with other fee conditions.
  await setConfig({ "fees.tariff_model": "fixed", "fees.fixed_percent": "9", "allocation.response_deadline_hours": "1", "allocation.signature_deadline_hours": "1" });
  await end(c.opportunityId);
  let rows = await allocations(c.opportunityId);
  const rates = () => query<{ fee_rate_percent: string; tariff_config_version_id: string }>("SELECT DISTINCT fee_rate_percent::text, tariff_config_version_id FROM invoice_obligation");
  assert.deepEqual(await rates(), [{ fee_rate_percent: "1", tariff_config_version_id: BOUND_VERSION_ID }]);
  const invoicesBefore = await query("SELECT obligation_id, fee_amount_irr::text, fee_rate_percent::text FROM invoice_obligation ORDER BY obligation_id");

  // After allocation: another change. The reserve replacement still uses the bound conditions.
  await setConfig({ "fees.fixed_percent": "5", "allocation.response_deadline_hours": "2" });
  // Decision D-291: a silent participant loses the allocation only when the organizer has confirmed.
  await confirmSetAsOrganizer(c.opportunityId, END + HOUR);
  await runReservationExpiry(await lease(RESERVATION_JOB, c.opportunityId, "w1", { allocation_id: rows[0].allocation_id }), "w1", at(END + 24 * HOUR));
  rows = await allocations(c.opportunityId);
  assert.deepEqual(rows.map((r) => [r.rank_at_selection, r.status, r.is_reserve_invitation]), [[1, "released", false], [2, "provisional", true]]);
  assert.deepEqual(await rates(), [{ fee_rate_percent: "1", tariff_config_version_id: BOUND_VERSION_ID }]);
  const reserve = await query<{ reservation_expires_at: Date }>("SELECT reservation_expires_at FROM allocation WHERE allocation_id = $1", [rows[1].allocation_id]);
  assert.equal(reserve[0].reservation_expires_at.getTime(), END + 48 * HOUR); // bound 24 h, not the later 2 h
  // Stored fee records are not recalculated.
  const invoicesAfter = await query("SELECT obligation_id, fee_amount_irr::text, fee_rate_percent::text FROM invoice_obligation WHERE allocation_id = $1 ORDER BY obligation_id", [rows[0].allocation_id]);
  assert.deepEqual(invoicesAfter, invoicesBefore);

  // A confirmation starts no second clock: the window of the reserve is still the bound one.
  const confirmed = await confirmAsWinner(c.bidders[1], c.opportunityId, rows[1].allocation_id, END + 25 * HOUR);
  assert.deepEqual([confirmed.state, confirmed.confirmDeadline], ["awaiting_other_side", new Date(END + 48 * HOUR).toISOString()]);
});

test("the bound fee conditions of a competition cannot be rewritten", async () => {
  const c = await competition({}, [["1300", "60"]]);
  await assert.rejects(
    query("UPDATE competition_opportunity SET fee_conditions = jsonb_set(fee_conditions, '{fixedPercent}', '\"9\"') WHERE opportunity_id = $1", [c.opportunityId]),
    /bound and cannot change/,
  );
});

test("result confirmation: one confirmation creates nothing; the second establishes the allocation and closes the competition (D-291, D-006)", async () => {
  const c = await competition({}, [["1300", "100"]]);
  await end(c.opportunityId);
  const [row] = await allocations(c.opportunityId);
  const foreign = await confirmAsWinner(actor(), c.opportunityId, row.allocation_id, END + HOUR).then(() => "ok", (e: DomainError) => e.code);
  assert.equal(foreign, "NOT_FOUND");
  const confirmed = await confirmAsWinner(c.bidders[0], c.opportunityId, row.allocation_id, END + HOUR);
  assert.deepEqual([confirmed.state, confirmed.otherSidePending], ["awaiting_other_side", true]);
  assert.equal((await allocations(c.opportunityId))[0].status, "provisional");
  assert.deepEqual([await count("fee_debt"), (await events("allocation.established")).length], [0, 0]);
  await confirmSetAsOrganizer(c.opportunityId, END + 2 * HOUR);
  assert.equal((await allocations(c.opportunityId))[0].status, "finalized");
  // Decision D-151: the event names the one counterparty that may be shown delivery details.
  const established = await events("allocation.established");
  assert.deepEqual([established.length, established[0].participant_party_id, established[0].established_at], [1, c.bidders[0].partyId, new Date(END + 2 * HOUR).toISOString()]);
  assert.equal(await count("fee_debt"), 2);
  assert.deepEqual(await outcome(c.opportunityId).then((o) => [o.outcome, o.remainder_requested_quantity]), ["closed_allocated", null]);
  assert.equal((await events("competition.closed_allocated")).length, 1);
  assert.equal(await count("scheduled_job WHERE job_type = $1 AND status = 'pending'", [RESERVATION_JOB]), 0);
});

test("reserves D-039: expiry releases the quantity to the next rank, one after another; nobody declines (D-322)", async () => {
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
  // Decision D-291: a silent participant loses the allocation only when the organizer has confirmed.
  await confirmSetAsOrganizer(c.opportunityId, END + HOUR);
  await runReservationExpiry(await lease(RESERVATION_JOB, c.opportunityId, "w1", { allocation_id: rows[0].allocation_id }), "w1", at(END + 24 * HOUR));
  rows = await allocations(c.opportunityId);
  assert.deepEqual(rows.map((r) => [r.rank_at_selection, r.status, r.is_reserve_invitation]), [[1, "released", false], [2, "provisional", true]]);
  assert.equal((await events("reserve.invited")).length, 1);
  assert.equal(await count("invoice_obligation"), 4); // the released allocation's fee records are neither removed nor recreated
  assert.equal(await count("invoice"), 0); // and nothing is invoiced before an establishment (D-326, D-337)

  // Rank 2 stays silent too, in its own window of 24 hours from the invitation: rank 3 is invited.
  await lapseUnconfirmed(c.opportunityId, rows[1].allocation_id, END + 25 * HOUR);
  rows = await allocations(c.opportunityId);
  assert.deepEqual(rows.map((r) => [r.rank_at_selection, r.status]), [[1, "released"], [2, "released"], [3, "provisional"]]);

  // Rank 3 expires too: reserves are exhausted and nothing was finalized.
  await confirmSetAsOrganizer(c.opportunityId, END + 49 * HOUR);
  await runReservationExpiry(await lease(RESERVATION_JOB, c.opportunityId, "w1", { allocation_id: rows[2].allocation_id }), "w1", at(END + 72 * HOUR));
  assert.deepEqual(await outcome(c.opportunityId).then((o) => [o.outcome, o.outcome_reason]), ["closed_no_winner", "reserves_exhausted"]);
  assert.equal((await events("reserve.expired")).length, 2);
  // TD-036: both events of a release name the two parties of that allocation.
  const named = (list: Array<Record<string, unknown>>) => list.map((e) => [e.allocation_id, e.participant_party_id, e.organizer_party_id]).sort();
  assert.deepEqual(named(await events("allocation.released")), rows.map((r) => [r.allocation_id, r.participant_party_id, c.organizerPartyId]).sort());
  assert.equal(new Set(rows.map((r) => r.participant_party_id)).size, 3);
  assert.deepEqual(named(await events("reserve.expired")), rows.slice(1).map((r) => [r.allocation_id, r.participant_party_id, c.organizerPartyId]).sort());
  const view = await listAllocations(c.opportunityId, c.bidders[0].partyId);
  assert.deepEqual(view.items.map((i) => [i.status, i.mine]), [["released", true]]);
});

test("reserves never take quantity from a live allocation and respect the released quantity", async () => {
  const c = await competition({}, [["1400", "60"], ["1300", "40"], ["1200", "50", { allOrNothing: true }], ["1100", "30"]]);
  await end(c.opportunityId);
  let rows = await allocations(c.opportunityId);
  assert.deepEqual(rows.map((r) => r.accepted_quantity), ["60", "40"]);
  await lapseUnconfirmed(c.opportunityId, rows[1].allocation_id, END + HOUR);
  rows = await allocations(c.opportunityId);
  // 40 is free: the all-or-nothing 50 cannot be met and is passed over; rank 4 takes 30.
  assert.deepEqual(rows.map((r) => [r.rank_at_selection, r.accepted_quantity, r.status]), [[1, "60", "provisional"], [2, "40", "released"], [4, "30", "provisional"]]);
});

test("Automatic Extension: one remainder request after finalization, never from a remainder (D-009, D-010)", async () => {
  const run = async (overrides: Record<string, unknown>) => {
    const c = await competition(overrides, [["1300", "60"]]);
    await end(c.opportunityId);
    const [row] = await allocations(c.opportunityId);
    await confirmAsWinner(c.bidders[0], c.opportunityId, row.allocation_id, END + HOUR);
    await confirmSetAsOrganizer(c.opportunityId, END + 2 * HOUR);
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
  await confirmAsWinner(c.bidders[0], c.opportunityId, rows[0].allocation_id, END + HOUR);
  await confirmSetAsOrganizer(c.opportunityId, END + 2 * HOUR);
  // The organizer has confirmed; the second winner stays silent and its window ends.
  await lapseUnconfirmed(c.opportunityId, rows[1].allocation_id);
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

test("outage D-157: a stale configuration copy stops nothing here; the competition ends, allocates and records its fees on its frozen conditions, before and after recovery", async () => {
  const c = await competition({ fee_conditions: feeConditions({ fixedPercent: "1.0", responseDeadlineHours: "24", signatureDeadlineHours: "12" }) },
    [["1400", "100"], ["1300", "100"]]);
  // The copy was last confirmed two hours ago and holds other, unfrozen values.
  await query("UPDATE config_sync_state SET last_synced_at = clock_timestamp() - interval '7200 seconds'");
  await setConfig({ "fees.tariff_model": "fixed", "fees.fixed_percent": "9", "allocation.response_deadline_hours": "1", "allocation.signature_deadline_hours": "1" });
  assert.equal(stalenessOf(await syncAgeSeconds()), "blocked");

  // An offer is still accepted and the competition still ends, on the parameters locked at activation.
  const late = actor();
  assert.equal(((await submitOffer(late, offerBody(c.opportunityId, "1200", "100"), at(MID + 10))).body as { status?: string }).status, "accepted");
  await end(c.opportunityId);
  assert.deepEqual(await outcome(c.opportunityId).then((o) => [o.phase, o.outcome, o.finalization_hold_reason]), ["closed", "allocating", null]);
  let rows = await allocations(c.opportunityId);
  assert.deepEqual(rows.map((r) => [r.rank_at_selection, r.status]), [[1, "provisional"]]);
  const invoices = () => query<{ invoice_id: string; allocation_id: string; liable_side: string; fee_amount_irr: string; fee_rate_percent: string; tariff_model: string; tariff_config_version_id: string }>(
    "SELECT obligation_id AS invoice_id, allocation_id, liable_side, fee_amount_irr::text, fee_rate_percent::text, tariff_model, tariff_config_version_id FROM invoice_obligation ORDER BY recorded_at, liable_side");
  const issued = await invoices();
  // 1.0 % of 1400 x 100, the announced rate with its configuration version; never the 9 % of the outdated copy.
  assert.deepEqual(issued.map((i) => [i.liable_side, i.fee_amount_irr, i.fee_rate_percent, i.tariff_model, i.tariff_config_version_id]),
    [["organizer", "1400", "1", "fixed", BOUND_VERSION_ID], ["winning_participant", "1400", "1", "fixed", BOUND_VERSION_ID]]);

  // The outage is reported, once per level, and claims no restriction of this service.
  const seen: StalenessAlert[] = [];
  const evaluate = () => evaluateStaleness(async (_db, alert) => { seen.push(alert); });
  await evaluate();
  await evaluate(); // a restarted process has only the database: nothing is sent again
  assert.deepEqual(seen.map((a) => a.event), ["config.sync_stale", "config.sync_blocked"]);
  assert.deepEqual(seen.map((a) => (syncAlertPayload(a) as Record<string, unknown>).restriction_active), [false, false]);

  // A second fee record for the same allocation and side cannot be stored, and the end job cannot run twice.
  await assert.rejects(query(
    `INSERT INTO invoice_obligation (obligation_id, allocation_id, opportunity_id, liable_party_id, liable_side, fee_basis_amount,
                                     fee_amount_irr, fee_rate_percent, tariff_model, tariff_config_version_id, recorded_at)
     SELECT gen_random_uuid(), allocation_id, opportunity_id, liable_party_id, liable_side, fee_basis_amount,
            fee_amount_irr, 9, tariff_model, tariff_config_version_id, recorded_at
       FROM invoice_obligation WHERE obligation_id = $1`, [issued[0].invoice_id]), /duplicate key/);
  await assert.rejects(lease(END_JOB, c.opportunityId), /no pending/);

  // Recovery brings a newer version with other fee conditions. Nothing recorded is recalculated,
  // the allocation stands, and the reserve replacement still gets its fee records on the frozen conditions.
  await query("UPDATE config_sync_state SET last_synced_at = clock_timestamp()");
  await setConfig({ "fees.fixed_percent": "5", "allocation.response_deadline_hours": "2" });
  await evaluate();
  assert.equal(seen[2]?.event, "config.sync_recovered");
  assert.deepEqual(await invoices(), issued);
  assert.deepEqual((await allocations(c.opportunityId)).map((r) => [r.allocation_id, r.status]), [[rows[0].allocation_id, "provisional"]]);
  // Decision D-291: a silent participant loses the allocation only when the organizer has confirmed.
  await confirmSetAsOrganizer(c.opportunityId, END + HOUR);
  await runReservationExpiry(await lease(RESERVATION_JOB, c.opportunityId, "w1", { allocation_id: rows[0].allocation_id }), "w1", at(END + 24 * HOUR));
  rows = await allocations(c.opportunityId);
  assert.deepEqual(rows.map((r) => [r.rank_at_selection, r.status, r.is_reserve_invitation]), [[1, "released", false], [2, "provisional", true]]);
  const reserve = (await invoices()).filter((i) => i.allocation_id === rows[1].allocation_id);
  assert.deepEqual(reserve.map((i) => [i.fee_amount_irr, i.fee_rate_percent, i.tariff_config_version_id]), [["1300", "1", BOUND_VERSION_ID], ["1300", "1", BOUND_VERSION_ID]]);
  assert.equal((await outcome(c.opportunityId)).outcome, "allocating");
});

test("full-offer allocation D-245: under competition-v2 an offer is allocated whole or passed over, and partial terms are refused", async () => {
  const v2 = { acceptedRuleVersion: "competition-v2" };
  const c = await competition({ rule_version: "competition-v2" }, [["1300", "60", v2], ["1200", "50", v2], ["1100", "40", v2]]);
  // The stored versions carry the whole-quantity term although the request did not state it.
  assert.deepEqual(
    (await query<{ all_or_nothing: boolean; min_acceptable_quantity: string | null }>(
      "SELECT all_or_nothing, min_acceptable_quantity::text FROM offer_version ORDER BY registration_number")).map((v) => [v.all_or_nothing, v.min_acceptable_quantity]),
    [[true, null], [true, null], [true, null]],
  );
  // A request that still asks for a partial quantity is refused, and nothing is recorded as an accepted version.
  for (const extra of [{ allOrNothing: false }, { minAcceptableQuantity: "20" }]) {
    const refused = await submitOffer(actor(), offerBody(c.opportunityId, "1250", "30", { ...v2, ...extra }), at(MID + 10));
    assert.equal((refused.body as { reason?: string }).reason, "PARTIAL_ACCEPTANCE_NOT_ALLOWED", JSON.stringify(refused.body));
  }
  await end(c.opportunityId);
  // Rank 2 (50) does not fit in the 40 left after rank 1 and is passed over; rank 3 (40) fits exactly.
  assert.deepEqual(
    (await allocations(c.opportunityId)).map((r) => [r.rank_at_selection, r.accepted_quantity, r.status]),
    [[1, "60", "provisional"], [3, "40", "provisional"]],
  );
});

test("rule version: an event carrying a version this service does not know is refused, and nothing is stored", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  await assert.rejects(publish({ rule_version: "competition-v9" }), /not known to this service/);
  assert.equal(await count("competition_opportunity"), 0);
});
