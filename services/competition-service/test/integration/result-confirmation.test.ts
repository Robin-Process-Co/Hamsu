import assert from "node:assert/strict";
import { END_JOB, RESERVATION_JOB, runCompetitionEnd } from "../../src/competition/closure";
import { submitOffer } from "../../src/competition/offers";
import {
  confirmAsOrganizer, confirmAsParticipant, ESTABLISHMENT_JOB, getOrganizerConfirmation, getParticipantConfirmation,
  requestOrganizerCode, requestParticipantCode, runEstablishment, runReservationExpiry,
} from "../../src/competition/result-confirmation";
import { listAllocations, listMyOffers } from "../../src/competition/queries";
import { query } from "../../src/infra/db";
import { DomainError } from "../../src/infra/errors";
import type { Actor } from "../../src/infra/identity";
import { test } from "../harness";
import {
  actor, at, confirmAsWinner, confirmationDouble, confirmSetAsOrganizer, count, DEFAULT_CONFIG, END, events, feeConditions, lease, offerBody,
  organizerActor, publish, resetDb, setActingParty, setConfig, setPartyStanding, setVerified, START, TEST_CODE,
} from "./helpers";

// Decision D-291 (Docs/proposals/result-confirmation.md). The identity double stands in for the
// code routes, so the code and its delivery are SIMULATED here; the database, the transactions and
// the jobs are the real ones.
const MID = START + 60_000;
const HOUR = 3_600_000;
const DEADLINE = END + 24 * HOUR;
process.env.ALLOCATION_HOLD_RETRY_SECONDS = "60";
const iso = (ms: number) => new Date(ms).toISOString();
const code = (attempt: Promise<unknown>) => attempt.then(() => "ok", (e: DomainError) => e.code);

/** A competition that has ended and selected its winners; offers are (price, quantity) in rank order. */
async function ended(offers: Array<[string, string]>, overrides: Record<string, unknown> = {}, closedAtEnd = false) {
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
  confirmationDouble.closed = closedAtEnd;
  await runCompetitionEnd(await lease(END_JOB, published.opportunityId), "w1", at(END));
  return { ...published, bidders, organizer: await organizerActor(published.opportunityId) };
}
type Stored = {
  allocation_id: string; participant_party_id: string; status: string; release_reason: string | null; confirmed_at: Date | null;
  organizer_confirmed_at: Date | null; established_at: Date | null; confirmation_suspension_reason: string | null;
  confirmation_window_held_at: Date | null; establishment_referred_at: Date | null; reservation_expires_at: Date | null;
};
const stored = (opportunityId: string) =>
  query<Stored>(
    `SELECT allocation_id, participant_party_id, status, release_reason, confirmed_at, organizer_confirmed_at, established_at, confirmation_suspension_reason,
            confirmation_window_held_at, establishment_referred_at, reservation_expires_at
       FROM allocation WHERE opportunity_id = $1 ORDER BY created_at, rank_at_selection`,
    [opportunityId],
  );
const expire = async (opportunityId: string, allocationId: string, ms: number) =>
  runReservationExpiry(await lease(RESERVATION_JOB, opportunityId, "w1", { allocation_id: allocationId }), "w1", at(ms));
const outcomeOf = async (opportunityId: string) =>
  (await query<{ outcome: string | null }>("SELECT outcome FROM competition_opportunity WHERE opportunity_id = $1", [opportunityId]))[0].outcome;

test("D-291 success with two winners: each allocation is established by its own two confirmations, with its debts at that moment, and no winner reads another's", async () => {
  const c = await ended([["1400", "60"], ["1300", "40"]]);
  const [a, b] = (await stored(c.opportunityId)).map((r) => r.allocation_id);

  // Before any code is asked for, the organizer sees the open set without an id.
  const open = await getOrganizerConfirmation(c.organizer.partyId, c.opportunityId, at(END + HOUR));
  assert.deepEqual([open.openSet?.setId, [...(open.openSet?.allocationIds ?? [])].sort()], [null, [a, b].sort()]);
  assert.deepEqual(open.allocations.map((x) => x.state), ["announced", "announced"]);
  // Nobody else reads it, and a winner reads only the own allocation.
  assert.equal(await code(getOrganizerConfirmation(c.bidders[0].partyId, c.opportunityId, at(END + HOUR))), "NOT_FOUND");
  assert.equal(await code(getParticipantConfirmation(c.bidders[1].partyId, c.opportunityId, a, at(END + HOUR))), "NOT_FOUND");
  assert.equal(await code(requestParticipantCode(c.bidders[1], c.opportunityId, a, at(END + HOUR))), "NOT_FOUND");

  // The first winner confirms: a confirmation alone creates nothing.
  const first = await confirmAsWinner(c.bidders[0], c.opportunityId, a, END + HOUR);
  assert.deepEqual([first.state, first.ownConfirmedAt, first.otherSidePending, first.establishedAt, first.confirmDeadline],
    ["awaiting_other_side", iso(END + HOUR), true, null, iso(DEADLINE)]);
  assert.deepEqual([await count("fee_debt"), (await events("allocation.established")).length], [0, 0]);

  // The organizer confirms both with one code: the first is established then, the second waits for its winner.
  await confirmSetAsOrganizer(c.opportunityId, END + 2 * HOUR);
  let rows = await stored(c.opportunityId);
  assert.deepEqual(rows.map((r) => [r.status, r.established_at?.toISOString() ?? null, r.organizer_confirmed_at?.toISOString()]),
    [["finalized", iso(END + 2 * HOUR), iso(END + 2 * HOUR)], ["provisional", null, iso(END + 2 * HOUR)]]);
  const debts = () => query<{ allocation_id: string; established_at: Date; due_at: Date }>("SELECT allocation_id, established_at, due_at FROM fee_debt ORDER BY established_at, liable_side");
  assert.deepEqual((await debts()).map((d) => [d.allocation_id, d.established_at.toISOString(), d.due_at.toISOString()]),
    [[a, iso(END + 2 * HOUR), iso(END + 74 * HOUR)], [a, iso(END + 2 * HOUR), iso(END + 74 * HOUR)]]);
  assert.deepEqual((await events("allocation.established")).map((e) => [e.allocation_id, e.participant_party_id, e.organizer_party_id, e.established_at, e.synthetic_test]),
    [[a, c.bidders[0].partyId, c.organizerPartyId, iso(END + 2 * HOUR), false]]);
  assert.equal((await getParticipantConfirmation(c.bidders[1].partyId, c.opportunityId, b, at(END + 2 * HOUR))).state, "awaiting_you");
  assert.equal(await outcomeOf(c.opportunityId), "allocating");

  // The second winner: a wrong code records nothing; the right one establishes; the same request again is no error.
  confirmationDouble.nowMs = END + 3 * HOUR;
  const issued = (await requestParticipantCode(c.bidders[1], c.opportunityId, b, at(END + 3 * HOUR))) as { requestId: string; attemptsLeft: number };
  assert.equal(await code(confirmAsParticipant(c.bidders[1], c.opportunityId, b, { requestId: issued.requestId, code: "000000" }, at(END + 3 * HOUR))), "CONFIRMATION_CODE_INVALID");
  assert.equal(await code(confirmAsParticipant(c.bidders[1], c.opportunityId, b, { requestId: issued.requestId }, at(END + 3 * HOUR))), "CONFIRMATION_REQUEST_INVALID");
  assert.equal((await stored(c.opportunityId))[1].confirmed_at, null);
  const second = await confirmAsParticipant(c.bidders[1], c.opportunityId, b, { requestId: issued.requestId, code: TEST_CODE }, at(END + 3 * HOUR));
  assert.deepEqual([second.state, second.establishedAt], ["established", iso(END + 3 * HOUR)]);
  const again = await confirmAsParticipant(c.bidders[1], c.opportunityId, b, { requestId: issued.requestId, code: TEST_CODE }, at(END + 4 * HOUR));
  assert.deepEqual([again.state, again.establishedAt], ["established", iso(END + 3 * HOUR)]);
  assert.equal(await code(confirmAsParticipant(c.bidders[1], c.opportunityId, b, { requestId: "another-request", code: TEST_CODE }, at(END + 4 * HOUR))), "CONFIRMATION_ALREADY_RECORDED");

  // One establishment and one debt per allocation and side, whatever was repeated.
  rows = await stored(c.opportunityId);
  assert.deepEqual(rows.map((r) => r.status), ["finalized", "finalized"]);
  assert.deepEqual([await count("fee_debt"), (await events("fee.debt_posted")).length, (await events("allocation.established")).length, (await events("allocation.side_confirmed")).length], [4, 4, 2, 4]);
  assert.equal(await outcomeOf(c.opportunityId), "closed_allocated");
  // Neither the code nor a request id reaches an event.
  const outbox = JSON.stringify(await query("SELECT payload FROM outbox_message"));
  assert.equal(outbox.includes(TEST_CODE) || outbox.includes(issued.requestId), false);
});

test("D-291 the organizer's confirmation is bound to the exact set: a set confirmed once takes no other request, and a reserve is not covered by the earlier confirmation", async () => {
  const c = await ended([["1400", "60"], ["1300", "40"], ["1200", "40"]]);
  const [a, b] = (await stored(c.opportunityId)).map((r) => r.allocation_id);
  confirmationDouble.nowMs = END + HOUR;
  const first = (await requestOrganizerCode(c.organizer, c.opportunityId, at(END + HOUR))) as { setId: string; setVersion: number; requestId: string; allocationIds: string[] };
  assert.deepEqual([first.setVersion, [...first.allocationIds].sort()], [1, [a, b].sort()]);
  // Asking again for the same list gives the same set.
  const repeat = (await requestOrganizerCode(c.organizer, c.opportunityId, at(END + HOUR))) as { setId: string; requestId: string };
  assert.equal(repeat.setId, first.setId);
  // Another party cannot ask or confirm for this competition.
  assert.equal(await code(requestOrganizerCode(c.bidders[0], c.opportunityId, at(END + HOUR))), "NOT_FOUND");

  // A set that was never made is refused, and nothing is recorded.
  const body = { setId: first.setId, setVersion: first.setVersion, requestId: repeat.requestId, code: TEST_CODE };
  assert.equal(await code(confirmAsOrganizer(c.organizer, c.opportunityId, { ...body, setVersion: 7 }, at(END + 2 * HOUR))), "CONFIRMATION_SET_CHANGED");
  assert.equal(await count("result_confirmation"), 0);
  // The organizer confirms the set the code was sent for. Nobody declines (D-322): the second winner stays
  // silent, lapses at the end of the window, and the next reserve is selected.
  confirmationDouble.nowMs = END + 2 * HOUR;
  await confirmAsOrganizer(c.organizer, c.opportunityId, body, at(END + 2 * HOUR));
  await expire(c.opportunityId, b, DEADLINE);
  const after = await stored(c.opportunityId);
  assert.deepEqual(after.map((r) => r.status), ["provisional", "released", "provisional"]);
  const reserve = after[2].allocation_id;
  // The confirmed set takes no other request, and it does not cover the reserve.
  assert.equal(await code(confirmAsOrganizer(c.organizer, c.opportunityId, { ...body, requestId: "another-request" }, at(DEADLINE + HOUR))), "CONFIRMATION_ALREADY_RECORDED");
  const open = (await getOrganizerConfirmation(c.organizer.partyId, c.opportunityId, at(DEADLINE + HOUR))) as { openSet: { allocationIds: string[] } | null };
  assert.deepEqual(open.openSet?.allocationIds, [reserve]);

  // A new code for the new set (the reserve alone) confirms exactly that.
  const confirmed = await confirmSetAsOrganizer(c.opportunityId, DEADLINE + HOUR);
  assert.equal(confirmed.openSet, null);
  const sets = await query<{ set_version: number; members: string }>(
    `SELECT s.set_version, (SELECT count(*)::text FROM result_confirmation_set_member m WHERE m.set_id = s.set_id) AS members
       FROM result_confirmation_set s ORDER BY s.set_version`);
  assert.deepEqual(sets.map((s) => [s.set_version, s.members]), [[1, "2"], [2, "1"]]);
  assert.deepEqual((await query<{ allocation_id: string }>("SELECT allocation_id FROM result_confirmation WHERE side = 'organizer' ORDER BY allocation_id")).map((r) => r.allocation_id), [a, b, reserve].sort());
  // The evidence cannot be rewritten.
  await assert.rejects(query("UPDATE result_confirmation SET verified_at = clock_timestamp()"), /cannot be changed or removed/);
  await assert.rejects(query("DELETE FROM result_confirmation_set_member"), /cannot be changed or removed/);
});

test("D-291 a code sent for a set is refused once that set has changed: the windows ended before the organizer answered", async () => {
  const c = await ended([["1400", "60"], ["1300", "40"]]);
  const [a, b] = (await stored(c.opportunityId)).map((r) => r.allocation_id);
  confirmationDouble.nowMs = END + HOUR;
  const sent = (await requestOrganizerCode(c.organizer, c.opportunityId, at(END + HOUR))) as { setId: string; setVersion: number; requestId: string; allocationIds: string[] };
  assert.deepEqual([...sent.allocationIds].sort(), [a, b].sort());
  // Nobody confirms. At the end of the window both allocations go to the administrator, so the set the code was sent for is no longer open.
  await expire(c.opportunityId, a, DEADLINE);
  await expire(c.opportunityId, b, DEADLINE);
  assert.deepEqual((await stored(c.opportunityId)).map((r) => [r.status, r.confirmation_suspension_reason]), [["provisional", "both_not_confirmed"], ["provisional", "both_not_confirmed"]]);
  const body = { setId: sent.setId, setVersion: sent.setVersion, requestId: sent.requestId, code: TEST_CODE };
  assert.equal(await code(confirmAsOrganizer(c.organizer, c.opportunityId, body, at(DEADLINE + HOUR))), "CONFIRMATION_SET_CHANGED");
  assert.deepEqual([await count("result_confirmation"), await count("fee_debt")], [0, 0]);
});

test("D-291 timeouts: a silent winner loses the allocation and the reserve is invited; a silent organizer suspends it for the administrator, with or without the winner", async () => {
  const c = await ended([["1400", "60"], ["1300", "40"], ["1200", "40"]]);
  const [a, b] = (await stored(c.opportunityId)).map((r) => r.allocation_id);
  await confirmSetAsOrganizer(c.opportunityId, END + HOUR);
  await confirmAsWinner(c.bidders[0], c.opportunityId, a, END + HOUR);

  // The second winner never confirms. One instant before the end nothing happens; at the end the allocation lapses.
  await expire(c.opportunityId, b, DEADLINE - 1);
  assert.equal((await stored(c.opportunityId))[1].status, "provisional");
  await query(
    `INSERT INTO scheduled_job (job_id, job_type, aggregate_id, payload, run_at, status, created_at, updated_at)
     VALUES (gen_random_uuid(), $1, $2, $3::jsonb, clock_timestamp(), 'pending', clock_timestamp(), clock_timestamp())`,
    [RESERVATION_JOB, c.opportunityId, JSON.stringify({ allocation_id: b, expires_at: iso(DEADLINE) })],
  );
  await expire(c.opportunityId, b, DEADLINE);
  let rows = await stored(c.opportunityId);
  assert.deepEqual(rows.map((r) => [r.status, r.release_reason]), [["finalized", null], ["released", "response_deadline_expired"], ["provisional", null]]);
  assert.equal((await getParticipantConfirmation(c.bidders[1].partyId, c.opportunityId, b, at(DEADLINE))).state, "lapsed");
  assert.equal(await code(confirmAsWinner(c.bidders[1], c.opportunityId, b, DEADLINE + 1)), "CONFIRMATION_NOT_OPEN");
  assert.deepEqual([await count("fee_debt"), (await events("reserve.invited")).length], [2, 1]);

  // The reserve confirms; the organizer does not confirm the new allocation: suspended, never released, no further reserve.
  const reserve = rows[2].allocation_id;
  const created = (await events("reserve.invited"))[0];
  assert.deepEqual([created.confirm_deadline, created.reservation_expires_at], [iso(DEADLINE + 24 * HOUR), iso(DEADLINE + 24 * HOUR)]);
  await confirmAsWinner(c.bidders[2], c.opportunityId, reserve, DEADLINE + HOUR);
  await expire(c.opportunityId, reserve, DEADLINE + 24 * HOUR);
  rows = await stored(c.opportunityId);
  assert.deepEqual([rows[2].status, rows[2].confirmation_suspension_reason, rows.length], ["provisional", "organizer_not_confirmed", 3]);
  const suspended = await events("allocation.confirmation_suspended");
  assert.deepEqual(suspended.map((e) => [e.allocation_id, e.reason, e.participant_party_id, e.organizer_party_id]), [[reserve, "organizer_not_confirmed", c.bidders[2].partyId, c.organizerPartyId]]);
  const seen = await getParticipantConfirmation(c.bidders[2].partyId, c.opportunityId, reserve, at(DEADLINE + 25 * HOUR));
  assert.deepEqual([seen.state, seen.endReason, seen.ownConfirmedAt], ["suspended", "organizer_not_confirmed", iso(DEADLINE + HOUR)]);
  // A suspended allocation takes no confirmation and creates nothing; the competition stays open for the administrator.
  assert.equal(await code(confirmSetAsOrganizer(c.opportunityId, DEADLINE + 25 * HOUR)), "CONFIRMATION_NOT_OPEN");
  assert.deepEqual([await count("fee_debt"), (await events("allocation.released")).length, await outcomeOf(c.opportunityId)], [2, 1, "allocating"]);

  // Both silent: suspended with its own reason.
  const d = await ended([["1300", "100"]]);
  const [only] = (await stored(d.opportunityId)).map((r) => r.allocation_id);
  await expire(d.opportunityId, only, DEADLINE);
  assert.deepEqual((await stored(d.opportunityId)).map((r) => [r.status, r.confirmation_suspension_reason]), [["provisional", "both_not_confirmed"]]);
  assert.equal(await code(confirmAsWinner(d.bidders[0], d.opportunityId, only, DEADLINE + 1)), "CONFIRMATION_NOT_OPEN");
  assert.equal(await count("fee_debt"), 0);
});

test("D-291 no lost confirmation: a code identity verified inside the window is recorded by the lapse job; one verified at the window end is not; while identity cannot be asked nothing lapses", async () => {
  const c = await ended([["1300", "100"]]);
  const [a] = (await stored(c.opportunityId)).map((r) => r.allocation_id);
  const winner = c.bidders[0];
  await confirmSetAsOrganizer(c.opportunityId, END + HOUR);
  // Identity verified the winner's code, and this service stopped before it recorded the answer.
  confirmationDouble.nowMs = END + 2 * HOUR;
  const issued = (await requestParticipantCode(winner, c.opportunityId, a, at(END + 2 * HOUR))) as { requestId: string };
  await confirmationDouble.port.check({ confirmationId: a, role: "winner", partyId: winner.partyId, accountId: winner.accountId, requestId: issued.requestId, code: TEST_CODE });
  assert.equal((await stored(c.opportunityId))[0].confirmed_at, null);

  // Identity cannot be asked at the window end: the job fails, and nothing lapses or is suspended.
  const job = await lease(RESERVATION_JOB, c.opportunityId, "w1", { allocation_id: a });
  confirmationDouble.down = true;
  await assert.rejects(runReservationExpiry(job, "w1", at(DEADLINE)));
  assert.deepEqual((await stored(c.opportunityId)).map((r) => [r.status, r.confirmation_suspension_reason]), [["provisional", null]]);
  confirmationDouble.down = false;
  await runReservationExpiry(job, "w1", at(DEADLINE));
  let rows = await stored(c.opportunityId);
  assert.deepEqual([rows[0].status, rows[0].confirmed_at?.toISOString(), await count("result_confirmation WHERE side = 'participant' AND request_id IS NULL")], ["provisional", iso(END + 2 * HOUR), 1]);

  // The hold of TD-049: while the winner's party is not verified the establishment waits; no debt, no lapse.
  setPartyStanding(winner.partyId, "IDENTITY_NOT_VERIFIED");
  await runEstablishment(await lease(ESTABLISHMENT_JOB, c.opportunityId), "w1", at(DEADLINE + HOUR));
  assert.deepEqual([(await stored(c.opportunityId))[0].status, await count("fee_debt"), await count("scheduled_job WHERE job_type = $1 AND status = 'pending'", [ESTABLISHMENT_JOB])], ["provisional", 0, 1]);
  assert.equal((await getParticipantConfirmation(winner.partyId, c.opportunityId, a, at(DEADLINE + HOUR))).state, "establishment_pending");
  setPartyStanding(winner.partyId, undefined);
  await runEstablishment(await lease(ESTABLISHMENT_JOB, c.opportunityId), "w1", at(DEADLINE + 2 * HOUR));
  rows = await stored(c.opportunityId);
  assert.deepEqual([rows[0].status, rows[0].established_at?.toISOString(), await count("fee_debt")], ["finalized", iso(DEADLINE + 2 * HOUR), 2]);
  assert.equal(await count("scheduled_job WHERE job_type = $1 AND status = 'pending'", [ESTABLISHMENT_JOB]), 0);

  // Verified exactly at the window end: late. The winner loses the allocation.
  const d = await ended([["1300", "100"]]);
  const [late] = (await stored(d.opportunityId)).map((r) => r.allocation_id);
  await confirmSetAsOrganizer(d.opportunityId, END + HOUR);
  confirmationDouble.nowMs = DEADLINE;
  const lateCode = (await requestParticipantCode(d.bidders[0], d.opportunityId, late, at(DEADLINE - 1))) as { requestId: string };
  await confirmationDouble.port.check({ confirmationId: late, role: "winner", partyId: d.bidders[0].partyId, accountId: d.bidders[0].accountId, requestId: lateCode.requestId, code: TEST_CODE });
  await expire(d.opportunityId, late, DEADLINE);
  assert.deepEqual((await stored(d.opportunityId)).map((r) => [r.status, r.release_reason, r.confirmed_at]), [["released", "response_deadline_expired", null]]);
  assert.equal(await count("result_confirmation WHERE side = 'participant'"), 0);
});

test("D-291 no debt without establishment: an opportunity that announced no payment period is confirmed by both sides and waits, with nothing recorded", async () => {
  const c = await ended([["1300", "100"]], { fee_conditions: feeConditions({ paymentDeadlineHours: null }) });
  const [a] = (await stored(c.opportunityId)).map((r) => r.allocation_id);
  await confirmAsWinner(c.bidders[0], c.opportunityId, a, END + HOUR);
  const organizer = await confirmSetAsOrganizer(c.opportunityId, END + 2 * HOUR);
  assert.deepEqual(organizer.allocations.map((x) => x.state), ["establishment_pending"]);
  assert.deepEqual([(await stored(c.opportunityId))[0].status, await count("fee_debt"), (await events("allocation.established")).length], ["provisional", 0, 0]);
  assert.equal(await count("scheduled_job WHERE job_type = $1 AND status = 'pending'", [ESTABLISHMENT_JOB]), 1);
  // The window end does not lapse an allocation both sides confirmed.
  await expire(c.opportunityId, a, DEADLINE);
  assert.deepEqual((await stored(c.opportunityId)).map((r) => [r.status, r.confirmation_suspension_reason]), [["provisional", null]]);
});

test("D-291 feature closed: no window runs. At the window end nothing lapses and nothing is suspended; when the code can be asked for again the allocation gets a full new window", async () => {
  // Upgrade case: allocations selected under the earlier rule, one of them confirmed under it, and the feature closed.
  const c = await ended([["1400", "60"], ["1300", "40"]]);
  const [a, b] = (await stored(c.opportunityId)).map((r) => r.allocation_id);
  await query("UPDATE allocation SET confirmed_at = $2 WHERE allocation_id = $1", [a, iso(END + HOUR)]);
  confirmationDouble.closed = true;
  for (const ms of [DEADLINE, DEADLINE + HOUR, DEADLINE + 30 * HOUR]) {
    await expire(c.opportunityId, a, ms);
    await expire(c.opportunityId, b, ms);
  }
  let rows = await stored(c.opportunityId);
  assert.deepEqual(rows.map((r) => [r.status, r.confirmation_suspension_reason, r.confirmation_window_held_at?.toISOString()]),
    [["provisional", null, iso(DEADLINE)], ["provisional", null, iso(DEADLINE)]]);
  assert.deepEqual([(await events("allocation.released")).length, (await events("allocation.confirmation_suspended")).length, (await events("reserve.invited")).length], [0, 0, 0]);
  // One waiting job per allocation, however often it ran.
  assert.equal(await count("scheduled_job WHERE job_type = $1 AND status = 'pending'", [RESERVATION_JOB]), 2);
  const held = await getParticipantConfirmation(c.bidders[1].partyId, c.opportunityId, b, at(DEADLINE + 30 * HOUR));
  assert.deepEqual([held.state, held.windowHeld, held.confirmDeadline], ["announced", true, null]);
  assert.equal(await code(requestParticipantCode(c.bidders[1], c.opportunityId, b, at(DEADLINE + 30 * HOUR))), "CONFIRMATION_NOT_AVAILABLE");
  assert.equal(await code(requestOrganizerCode(c.organizer, c.opportunityId, at(DEADLINE + 30 * HOUR))), "CONFIRMATION_NOT_AVAILABLE");

  // The feature opens long after the old window ended: nothing lapses at once, each gets the full window from then.
  confirmationDouble.closed = false;
  const opened = DEADLINE + 40 * HOUR;
  await expire(c.opportunityId, a, opened);
  await expire(c.opportunityId, b, opened);
  rows = await stored(c.opportunityId);
  assert.deepEqual(rows.map((r) => [r.status, r.confirmation_window_held_at, r.reservation_expires_at?.toISOString()]),
    [["provisional", null, iso(opened + 24 * HOUR)], ["provisional", null, iso(opened + 24 * HOUR)]]);
  const moved = await events("allocation.confirmation_deadline_extended");
  assert.deepEqual(moved.map((e) => [e.previous_deadline, e.confirm_deadline, e.disruption_id, e.reason]).sort(),
    [[iso(DEADLINE), iso(opened + 24 * HOUR), null, "confirmation_not_available"], [iso(DEADLINE), iso(opened + 24 * HOUR), null, "confirmation_not_available"]]);
  assert.equal(await count("scheduled_job WHERE job_type = $1 AND status = 'pending'", [RESERVATION_JOB]), 2);

  // The confirmation of the earlier rule does not count: with the organizer's confirmation alone nothing is established.
  const legacy = await getParticipantConfirmation(c.bidders[0].partyId, c.opportunityId, a, at(opened + HOUR));
  assert.deepEqual([legacy.state, legacy.ownConfirmedAt, legacy.windowHeld], ["announced", null, false]);
  await confirmSetAsOrganizer(c.opportunityId, opened + HOUR);
  assert.deepEqual([(await stored(c.opportunityId))[0].status, await count("fee_debt"), await count("scheduled_job WHERE job_type = $1", [ESTABLISHMENT_JOB])], ["provisional", 0, 0]);
  assert.equal((await getParticipantConfirmation(c.bidders[0].partyId, c.opportunityId, a, at(opened + HOUR))).state, "awaiting_you");
  // That participant confirms again, with a code, and the allocation is established.
  await confirmAsWinner(c.bidders[0], c.opportunityId, a, opened + 2 * HOUR);
  rows = await stored(c.opportunityId);
  assert.deepEqual([rows[0].status, rows[0].confirmed_at?.toISOString(), await count("fee_debt")], ["finalized", iso(opened + 2 * HOUR), 2]);
  // The other one, never confirmed by its participant, lapses at the end of the new window and not before.
  await expire(c.opportunityId, b, opened + 24 * HOUR);
  assert.deepEqual((await stored(c.opportunityId)).map((r) => [r.status, r.release_reason]), [["finalized", null], ["released", "response_deadline_expired"]]);

  // A legacy confirmation alone at the window end, feature open: the organizer confirmed, the participant did not confirm again, so it lapses.
  const d = await ended([["1300", "100"]]);
  const [only] = (await stored(d.opportunityId)).map((r) => r.allocation_id);
  await query("UPDATE allocation SET confirmed_at = $2 WHERE allocation_id = $1", [only, iso(END + HOUR)]);
  await confirmSetAsOrganizer(d.opportunityId, END + 2 * HOUR);
  await expire(d.opportunityId, only, DEADLINE);
  assert.deepEqual((await stored(d.opportunityId)).map((r) => [r.status, r.release_reason]), [["released", "response_deadline_expired"]]);
  assert.equal(await count("fee_debt"), 0);
});

test("D-291 feature closed at selection: the allocation is held from its first moment and its window starts when the feature opens", async () => {
  // As on a host: neither retry setting exists. The closed path must not depend on one.
  const savedRetry = process.env.ALLOCATION_HOLD_RETRY_SECONDS;
  delete process.env.ALLOCATION_HOLD_RETRY_SECONDS;
  delete process.env.RESULT_CONFIRMATION_RETRY_SECONDS;
  try {
    await closedAtSelection();
  } finally {
    process.env.ALLOCATION_HOLD_RETRY_SECONDS = savedRetry;
  }
});

async function closedAtSelection() {
  const c = await ended([["1300", "100"]], {}, true);
  const created = (await events("allocation.created"))[0];
  assert.deepEqual([created.confirm_deadline, created.window_held], [null, true]);
  let [row] = await stored(c.opportunityId);
  assert.deepEqual([row.status, row.confirmation_window_held_at?.toISOString()], ["provisional", iso(END)]);
  await expire(c.opportunityId, row.allocation_id, END + HOUR);
  assert.equal((await stored(c.opportunityId))[0].confirmation_window_held_at?.toISOString(), iso(END));
  // The list reads state no deadline while none is running.
  const lists = async () => [
    (await listMyOffers(c.bidders[0].partyId, { limit: 10, cursor: undefined })).items[0].allocation?.reservationExpiresAt ?? null,
    (await listAllocations(c.opportunityId, c.bidders[0].partyId)).items[0].reservationExpiresAt,
    (await listAllocations(c.opportunityId, c.organizer.partyId)).items[0].reservationExpiresAt,
  ];
  assert.deepEqual(await lists(), [null, null, null]);
  confirmationDouble.closed = false;
  await expire(c.opportunityId, row.allocation_id, END + 100 * HOUR);
  [row] = await stored(c.opportunityId);
  assert.deepEqual([row.status, row.confirmation_window_held_at, row.reservation_expires_at?.toISOString()], ["provisional", null, iso(END + 124 * HOUR)]);
  assert.deepEqual(await lists(), [iso(END + 124 * HOUR), iso(END + 124 * HOUR), iso(END + 124 * HOUR)]);
  await confirmAsWinner(c.bidders[0], c.opportunityId, row.allocation_id, END + 101 * HOUR);
  await confirmSetAsOrganizer(c.opportunityId, END + 102 * HOUR);
  assert.deepEqual([(await stored(c.opportunityId))[0].status, await count("fee_debt")], ["finalized", 2]);
  // A blocked establishment waits without the setting too.
  const d = await ended([["1300", "100"]]);
  const [only] = (await stored(d.opportunityId)).map((r) => r.allocation_id);
  await confirmSetAsOrganizer(d.opportunityId, END + HOUR);
  setPartyStanding(d.bidders[0].partyId, null); // identity cannot be read
  await confirmAsWinner(d.bidders[0], d.opportunityId, only, END + 2 * HOUR);
  await runEstablishment(await lease(ESTABLISHMENT_JOB, d.opportunityId), "w1", at(END + 3 * HOUR));
  assert.deepEqual([(await stored(d.opportunityId))[0].status, await count("fee_debt"), await count("scheduled_job WHERE job_type = $1 AND status = 'pending'", [ESTABLISHMENT_JOB])], ["provisional", 0, 1]);
  const next = await query<{ run_at: Date }>("SELECT run_at FROM scheduled_job WHERE job_type = $1 AND status = 'pending'", [ESTABLISHMENT_JOB]);
  assert.equal(next[0].run_at.toISOString(), iso(END + 3 * HOUR + 300_000));
}

test("D-291 a suspended allocation is with the administrator: nothing is released and no reserve is invited", async () => {
  const c = await ended([["1300", "100"], ["1200", "100"]]);
  const [a] = (await stored(c.opportunityId)).map((r) => r.allocation_id);
  await confirmAsWinner(c.bidders[0], c.opportunityId, a, END + HOUR);
  await expire(c.opportunityId, a, DEADLINE);
  assert.equal((await stored(c.opportunityId))[0].confirmation_suspension_reason, "organizer_not_confirmed");
  const rows = await stored(c.opportunityId);
  assert.deepEqual([rows.length, rows[0].status, (await events("allocation.released")).length, (await events("reserve.invited")).length], [1, "provisional", 0, 0]);
});

test("D-291 amendment (OD-106): a confirmation stands when the representative is replaced afterwards; the establishment asks about the party, and a party held for good is referred once", async () => {
  // The winner's representative confirmed and no longer acts for the company; the company itself is in order.
  const c = await ended([["1300", "100"]]);
  const [a] = (await stored(c.opportunityId)).map((r) => r.allocation_id);
  const winner = c.bidders[0];
  await confirmAsWinner(winner, c.opportunityId, a, END + HOUR);
  setActingParty(winner, null, "REPRESENTATIVE_NOT_AUTHORIZED");
  setVerified(winner, false);
  await confirmSetAsOrganizer(c.opportunityId, END + 2 * HOUR);
  let [row] = await stored(c.opportunityId);
  assert.deepEqual([row.status, row.established_at?.toISOString(), await count("fee_debt"), (await events("allocation.establishment_referred")).length],
    ["finalized", iso(END + 2 * HOUR), 2, 0]);

  // An unverified party only waits: no referral. A party joined to another is held for good: referred once, with identity's reason.
  const d = await ended([["1300", "100"]]);
  const [b] = (await stored(d.opportunityId)).map((r) => r.allocation_id);
  const other = d.bidders[0];
  await confirmSetAsOrganizer(d.opportunityId, END + HOUR);
  setPartyStanding(other.partyId, "IDENTITY_NOT_VERIFIED");
  await confirmAsWinner(other, d.opportunityId, b, END + 2 * HOUR);
  assert.deepEqual([(await stored(d.opportunityId))[0].establishment_referred_at, (await events("allocation.establishment_referred")).length], [null, 0]);
  // The referred reason is found wherever it stands among identity's reasons.
  setPartyStanding(other.partyId, ["IDENTITY_NOT_VERIFIED", "TRADING_PARTY_SUPERSEDED"]);
  await runEstablishment(await lease(ESTABLISHMENT_JOB, d.opportunityId), "w1", at(END + 3 * HOUR));
  await runEstablishment(await lease(ESTABLISHMENT_JOB, d.opportunityId), "w1", at(END + 4 * HOUR));
  [row] = await stored(d.opportunityId);
  assert.deepEqual([row.status, row.establishment_referred_at?.toISOString(), await count("fee_debt")], ["provisional", iso(END + 3 * HOUR), 0]);
  const referred = await events("allocation.establishment_referred");
  assert.deepEqual(referred.map((e) => [e.allocation_id, e.reason, e.identity_reason, e.referred_at]), [[b, "party_held", "TRADING_PARTY_SUPERSEDED", iso(END + 3 * HOUR)]]);
  assert.equal((await query<{ r: string }>("SELECT establishment_referral_reason AS r FROM allocation WHERE allocation_id = $1", [b]))[0].r, "TRADING_PARTY_SUPERSEDED");
  // The wait is one job row, however often it ran.
  assert.equal(await count("scheduled_job WHERE job_type = $1", [ESTABLISHMENT_JOB]), 1);
  const seen = await getParticipantConfirmation(other.partyId, d.opportunityId, b, at(END + 4 * HOUR));
  assert.deepEqual([seen.state, seen.referredAt], ["establishment_pending", iso(END + 3 * HOUR)]);
  // The window end changes nothing for an allocation both sides confirmed.
  await expire(d.opportunityId, b, DEADLINE);
  assert.deepEqual((await stored(d.opportunityId)).map((r) => [r.status, r.confirmation_suspension_reason]), [["provisional", null]]);
  // The organizer's party held is the same hold.
  setPartyStanding(other.partyId, undefined);
  setPartyStanding(d.organizer.partyId, "PARTY_HOLDER_UNCLEAR");
  await runEstablishment(await lease(ESTABLISHMENT_JOB, d.opportunityId), "w1", at(DEADLINE + HOUR));
  assert.equal((await stored(d.opportunityId))[0].status, "provisional");
  setPartyStanding(d.organizer.partyId, undefined);
  await runEstablishment(await lease(ESTABLISHMENT_JOB, d.opportunityId), "w1", at(DEADLINE + 2 * HOUR));
  [row] = await stored(d.opportunityId);
  assert.deepEqual([row.status, await count("fee_debt")], ["finalized", 2]);
});
