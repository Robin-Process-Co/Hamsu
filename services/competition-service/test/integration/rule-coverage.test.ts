import assert from "node:assert/strict";
import { configureAutoBid, runAutoBidCheck } from "../../src/competition/autobid";
import { declineAllocation, END_JOB, runCompetitionEnd } from "../../src/competition/closure";
import { confirmAsWinner } from "./helpers";
import { AUTOBID_JOB, submitOffer } from "../../src/competition/offers";
import { query } from "../../src/infra/db";
import { DomainError } from "../../src/infra/errors";
import type { Actor } from "../../src/infra/identity";
import { claimDueJob } from "../../src/infra/jobs";
import { test } from "../harness";
import { actor, at, count, DEFAULT_CONFIG, END, events, lease, offerBody, publish, resetDb, setConfig, START } from "./helpers";

const MID = START + 60_000;
const HOUR = 3_600_000;

/** One competition with the given offers, each accepted one millisecond after the other. */
async function competition(overrides: Record<string, unknown>, offers: Array<[string, string]>) {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const published = await publish(overrides);
  const bidders: Actor[] = [];
  for (const [i, [price, quantity]] of offers.entries()) {
    const bidder = actor();
    bidders.push(bidder);
    const result = await submitOffer(bidder, offerBody(published.opportunityId, price, quantity), at(MID + i));
    assert.equal((result.body as { status?: string }).status, "accepted", JSON.stringify(result.body));
  }
  return { ...published, bidders };
}
const end = async (opportunityId: string) => runCompetitionEnd(await lease(END_JOB, opportunityId), "w1", at(END));
const allocations = (opportunityId: string) =>
  query<{ allocation_id: string; participant_party_id: string; accepted_quantity: string; status: string; confirmed_at: Date | null }>(
    `SELECT allocation_id, participant_party_id, accepted_quantity::text, status, confirmed_at
       FROM allocation WHERE opportunity_id = $1 ORDER BY created_at, rank_at_selection`,
    [opportunityId],
  );
const outcome = async (opportunityId: string) =>
  (await query<{ outcome: string | null; outcome_reason: string | null }>(
    "SELECT outcome, outcome_reason FROM competition_opportunity WHERE opportunity_id = $1", [opportunityId]))[0];
const code = (work: Promise<unknown>) => work.then(() => "ok", (e: unknown) => (e instanceof DomainError ? e.code : `error: ${(e as Error).message}`));
const prices = async (partyId: string) =>
  (await query<{ unit_price: string }>(
    `SELECT v.unit_price::text FROM offer_version v JOIN offer o ON o.offer_id = v.offer_id
      WHERE o.participant_party_id = $1 ORDER BY v.version_no`,
    [partyId],
  )).map((v) => v.unit_price);
const instruction = async (partyId: string) =>
  (await query<{ instruction_id: string; status: string; stop_reason: string | null }>(
    "SELECT instruction_id, status, stop_reason FROM automatic_bid_instruction WHERE participant_party_id = $1", [partyId]))[0];

test("confirmation window D-038, D-291: a confirmation at the window end and after it is refused; a second confirmation and any answer to a released allocation are refused", async () => {
  const c = await competition({}, [["1300", "100"], ["1200", "100"]]);
  await end(c.opportunityId);
  const [row] = await allocations(c.opportunityId);
  const winner = c.bidders[0];
  // The bound response deadline is 24 hours after the end.
  const deadline = END + 24 * HOUR;
  assert.equal(await code(confirmAsWinner(winner, c.opportunityId, row.allocation_id, deadline)), "CONFIRMATION_DEADLINE_PASSED");
  assert.equal(await code(confirmAsWinner(winner, c.opportunityId, row.allocation_id, deadline + 1)), "CONFIRMATION_DEADLINE_PASSED");
  // A refused confirmation changes nothing: releasing is the expiry job's work.
  assert.deepEqual((await allocations(c.opportunityId)).map((a) => [a.status, a.confirmed_at]), [["provisional", null]]);
  assert.equal((await events("allocation.side_confirmed")).length, 0);

  // The last instant before the deadline is in time. The same confirmation again is refused and announced once.
  assert.equal(await code(confirmAsWinner(winner, c.opportunityId, row.allocation_id, deadline - 1)), "ok");
  assert.equal(await code(confirmAsWinner(winner, c.opportunityId, row.allocation_id, deadline - 1)), "CONFIRMATION_ALREADY_RECORDED");
  assert.equal((await events("allocation.side_confirmed")).length, 1);

  // A released allocation takes no answer any more, from the party it belonged to either.
  const d = await competition({}, [["1300", "100"], ["1200", "100"]]);
  await end(d.opportunityId);
  const [first] = await allocations(d.opportunityId);
  assert.equal(await code(declineAllocation(d.bidders[0], d.opportunityId, first.allocation_id, at(END + HOUR))), "ok");
  assert.equal(await code(confirmAsWinner(d.bidders[0], d.opportunityId, first.allocation_id, END + HOUR + 1)), "CONFIRMATION_NOT_OPEN");
  assert.equal(await code(declineAllocation(d.bidders[0], d.opportunityId, first.allocation_id, at(END + HOUR + 1))), "ALLOCATION_NOT_PROVISIONAL");
  assert.equal((await events("allocation.released")).length, 1);
  assert.deepEqual((await allocations(d.opportunityId)).map((a) => [a.participant_party_id, a.status]), [
    [d.bidders[0].partyId, "released"], [d.bidders[1].partyId, "provisional"],
  ]);
});

test("automatic bidding with a maximum step (§5.5, §6.4 to §6.6): a winning price within the step is submitted; one beyond it stops the instruction with a notice and no fallback price", async () => {
  // Grid from 1000 in steps of 50; one revision may raise the price by 150 at most.
  const c = await competition({ max_price_step: "150" }, [["1100", "100"], ["1200", "100"]]);
  const me = c.bidders[0];
  await configureAutoBid(me, { opportunityId: c.opportunityId, limitPrice: "2000" }, at(MID + 1000));
  // 1250 ranks first and is exactly 150 above 1100.
  await runAutoBidCheck(await lease(AUTOBID_JOB, c.opportunityId), "w1", at(MID + 121_000));
  assert.deepEqual(await prices(me.partyId), ["1100", "1250"]);
  assert.equal((await instruction(me.partyId)).status, "active");

  // Another party now leads at 1450. First rank needs 1500, which is 250 above 1250.
  const leader = actor();
  assert.equal(((await submitOffer(leader, offerBody(c.opportunityId, "1450", "100"), at(MID + 130_000))).body as { status?: string }).status, "accepted");
  await runAutoBidCheck(await lease(AUTOBID_JOB, c.opportunityId), "w1", at(MID + 241_000));
  // Nothing is submitted: neither 1400, the largest step, nor any other price that would not rank first.
  assert.deepEqual(await prices(me.partyId), ["1100", "1250"]);
  const stopped = await instruction(me.partyId);
  assert.deepEqual([stopped.status, stopped.stop_reason], ["exhausted", "no_first_rank_price"]);
  assert.deepEqual(
    (await events("offer.autobid_stopped", c.opportunityId)).map((e) => [e.participant_party_id, e.reason]),
    [[me.partyId, "no_first_rank_price"]],
  );
  assert.equal(await count("scheduled_job WHERE job_type = $1 AND status = 'pending'", [AUTOBID_JOB]), 0);
});

test("automatic checks due at the same instant (§6.7): the smaller queue-entry number goes first, and the second check reads the ranking the first one left", async () => {
  const c = await competition({}, [["1100", "100"], ["1150", "100"], ["1300", "100"]]);
  const [a, b] = c.bidders;
  // Both instructions are set at the same instant with the same interval, so both checks are due together.
  await configureAutoBid(a, { opportunityId: c.opportunityId, limitPrice: "2000" }, at(MID + 1000));
  await configureAutoBid(b, { opportunityId: c.opportunityId, limitPrice: "2000" }, at(MID + 1000));
  const due = await query<{ instruction_id: string; n: string; run_at: Date }>(
    `SELECT payload->>'instruction_id' AS instruction_id, payload->>'queue_entry_no' AS n, run_at
       FROM scheduled_job WHERE job_type = $1 AND status = 'pending' ORDER BY created_at`,
    [AUTOBID_JOB],
  );
  assert.equal(due.length, 2);
  assert.equal(due[0].run_at.getTime(), due[1].run_at.getTime());
  assert.equal(BigInt(due[0].n) < BigInt(due[1].n), true);
  // The order is the number's, not the order of creation: the check created first gets the larger number here.
  // Both are also made due for the worker's own clock, which is how the worker finds them.
  await query(
    `UPDATE scheduled_job SET run_at = TIMESTAMPTZ '2020-01-01T00:00:00Z',
            payload = CASE WHEN payload->>'instruction_id' = $2 THEN jsonb_set(payload, '{queue_entry_no}', to_jsonb($3::text)) ELSE payload END
      WHERE job_type = $1 AND status = 'pending'`,
    [AUTOBID_JOB, due[0].instruction_id, String(BigInt(due[1].n) + 1000n)],
  );
  assert.equal(due[0].instruction_id, (await instruction(a.partyId)).instruction_id);

  const first = await claimDueJob("w1", [AUTOBID_JOB], 60);
  assert.equal(first?.payload.instruction_id, (await instruction(b.partyId)).instruction_id);
  await runAutoBidCheck(first!, "w1", at(MID + 121_000));
  // B overtakes 1300 with 1350.
  assert.deepEqual(await prices(b.partyId), ["1150", "1350"]);

  const second = await claimDueJob("w1", [AUTOBID_JOB], 60);
  assert.equal(second?.payload.instruction_id, (await instruction(a.partyId)).instruction_id);
  await runAutoBidCheck(second!, "w1", at(MID + 121_000));
  // A read the ranking after B's check: 1350 would only tie and lose, so it submits 1400.
  assert.deepEqual(await prices(a.partyId), ["1100", "1400"]);
});

test("automatic bidding limit (§6.5): a limit equal to the own current price is accepted and one step behind it is refused, for an auction and for a tender", async () => {
  const auction = await competition({}, [["1300", "100"]]);
  const set = (who: Actor, opportunityId: string, limitPrice: string) => code(configureAutoBid(who, { opportunityId, limitPrice }, at(MID + 1000)));
  assert.equal(await set(auction.bidders[0], auction.opportunityId, "1250"), "LIMIT_BEHIND_CURRENT_PRICE");
  assert.equal(await count("automatic_bid_instruction"), 0);
  assert.equal(await set(auction.bidders[0], auction.opportunityId, "1300"), "ok");

  // A tender moves down: the limit is a floor, and a floor above the own price is behind it.
  const tender = await competition({ competition_mode: "tender" }, [["800", "100"]]);
  assert.equal(await set(tender.bidders[0], tender.opportunityId, "850"), "LIMIT_BEHIND_CURRENT_PRICE");
  assert.equal(await count("automatic_bid_instruction"), 0);
  assert.equal(await set(tender.bidders[0], tender.opportunityId, "800"), "ok");
});

test("end job with the organizer's conditions (§3.3, §12.3, §13.4): full completion not met, the winner limit and the minimum quantity of one allocation", async () => {
  // Full completion: 60 of 100 can be allocated, so nobody wins and no fee record is made.
  const full = await competition({ full_completion_required: true }, [["1300", "40"], ["1200", "20"]]);
  await end(full.opportunityId);
  assert.deepEqual(await outcome(full.opportunityId).then((o) => [o.outcome, o.outcome_reason]), ["closed_no_winner", "full_completion_not_met"]);
  assert.deepEqual([await count("allocation"), await count("invoice"), await count("invoice_obligation")], [0, 0, 0]);
  assert.deepEqual((await events("competition.closed_no_winner")).map((e) => e.reason), ["full_completion_not_met"]);

  // Winner limit: the two best ranks win; the third gets nothing although quantity is left.
  const capped = await competition({ max_winner_count: 2 }, [["1300", "20"], ["1250", "20"], ["1200", "20"]]);
  await end(capped.opportunityId);
  assert.deepEqual(
    (await allocations(capped.opportunityId)).map((a) => [a.participant_party_id, a.accepted_quantity, a.status]),
    [[capped.bidders[0].partyId, "20", "provisional"], [capped.bidders[1].partyId, "20", "provisional"]],
  );
  assert.equal((await outcome(capped.opportunityId)).outcome, "allocating");

  // Minimum quantity of one allocation: after rank one takes 80, the 20 left are below 30, so the
  // lower ranks are passed over and nothing smaller is allocated.
  const minimum = await competition({ min_allocation_quantity: "30" }, [["1300", "80"], ["1250", "40"], ["1200", "20"]]);
  await end(minimum.opportunityId);
  assert.deepEqual(
    (await allocations(minimum.opportunityId)).map((a) => [a.participant_party_id, a.accepted_quantity]),
    [[minimum.bidders[0].partyId, "80"]],
  );
});
