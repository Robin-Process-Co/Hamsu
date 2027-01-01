import assert from "node:assert/strict";
import { END_JOB, RESERVATION_JOB, runCompetitionEnd } from "../../src/competition/closure";
import {
  cancelReviewCase, extendReviewCase, getReviewCase, listReviewCases, recordReviewNote, REVIEW_LIMIT_JOB, runReviewLimit,
} from "../../src/competition/confirmation-review";
import { submitOffer } from "../../src/competition/offers";
import { requestParticipantCode, runReservationExpiry } from "../../src/competition/result-confirmation";
import { query } from "../../src/infra/db";
import { DomainError } from "../../src/infra/errors";
import type { Actor } from "../../src/infra/identity";
import { test } from "../harness";
import {
  actor, at, confirmAsWinner, confirmationDouble, confirmSetAsOrganizer, count, DEFAULT_CONFIG, END, events, lapseUnconfirmed, lease, offerBody,
  publish, resetDb, setConfig, START, TEST_CODE,
} from "./helpers";

// Decision D-323 (Docs/proposals/result-confirmation.md §6.4). The identity double stands in for the
// code routes; the database, the transactions and the jobs are the real ones.
const HOUR = 3_600_000;
process.env.ALLOCATION_HOLD_RETRY_SECONDS ??= "60";
const DEADLINE = END + 24 * HOUR;
const LIMIT = DEADLINE + 48 * HOUR;
const OPERATOR = { operatorId: "operator-1" };
const iso = (ms: number) => new Date(ms).toISOString();
const code = (attempt: Promise<unknown>) => attempt.then(() => "ok", (e: DomainError) => e.code ?? String((e as Error).message));

/** A competition that ended with one selected winner whose window ends at DEADLINE. */
async function selected() {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const published = await publish();
  const bidder: Actor = actor();
  const result = await submitOffer(bidder, offerBody(published.opportunityId, "1400", "60"), at(START + 60_000));
  assert.equal((result.body as { status?: string }).status, "accepted", JSON.stringify(result.body));
  await runCompetitionEnd(await lease(END_JOB, published.opportunityId), "w1", at(END));
  const [row] = await query<{ allocation_id: string; participant_party_id: string; reservation_expires_at: Date }>(
    "SELECT allocation_id, participant_party_id, reservation_expires_at FROM allocation WHERE opportunity_id = $1", [published.opportunityId]);
  assert.equal(row.reservation_expires_at.getTime(), DEADLINE);
  return { ...published, bidder, allocationId: row.allocation_id, winnerPartyId: row.participant_party_id };
}
const stored = async (allocationId: string) =>
  (await query<{ status: string; suspended: Date | null; reason: string | null; expires: Date | null; release_reason: string | null }>(
    `SELECT status, confirmation_suspended_at AS suspended, confirmation_suspension_reason AS reason, reservation_expires_at AS expires, release_reason
       FROM allocation WHERE allocation_id = $1`, [allocationId]))[0];
const steps = async (allocationId: string) =>
  (await query<{ step: string }>("SELECT step FROM confirmation_review_step WHERE allocation_id = $1 ORDER BY step_no", [allocationId])).map((s) => s.step);
/** Runs the window end of the allocation at the end the job itself carries. */
async function windowEnd(opportunityId: string, allocationId: string): Promise<number> {
  const job = await lease(RESERVATION_JOB, opportunityId, "w1", { allocation_id: allocationId });
  const ms = Date.parse(String(job.payload.expires_at));
  await runReservationExpiry(job, "w1", at(ms));
  return ms;
}

test("review D-323: a silent window opens one case with its limit; a note changes nothing; one extension gives the missing sides a window and the transaction is established", async () => {
  const c = await selected();
  await lapseUnconfirmed(c.opportunityId, c.allocationId);
  assert.deepEqual([(await stored(c.allocationId)).reason, await steps(c.allocationId)], ["both_not_confirmed", ["opened"]]);
  const [opened] = await query<{ opened_at: Date; limit_at: Date; limit_hours: number }>("SELECT opened_at, limit_at, limit_hours FROM confirmation_review WHERE allocation_id = $1", [c.allocationId]);
  assert.deepEqual([opened.opened_at.getTime(), opened.limit_at.getTime(), opened.limit_hours], [DEADLINE, LIMIT, 48]);
  assert.equal(await count("scheduled_job WHERE job_type = $1 AND status = 'pending' AND run_at = $2", [REVIEW_LIMIT_JOB, iso(LIMIT)]), 1);

  const read = await getReviewCase(c.allocationId, at(DEADLINE + HOUR));
  assert.deepEqual(
    [read.state, read.openingReason, read.openedAt, read.limitAt, read.remainingSeconds, read.extension, read.confirmDeadline, read.participantConfirmedAt, read.organizerConfirmedAt],
    ["in_review", "both_not_confirmed", iso(DEADLINE), iso(LIMIT), 47 * 3600, null, null, null, null]);
  // No party is part of the read.
  const text = JSON.stringify([read, await listReviewCases({ includeClosed: true }, at(DEADLINE + HOUR))]);
  assert.equal(text.includes(c.winnerPartyId) || text.includes(c.organizerPartyId), false);
  assert.deepEqual((await listReviewCases({ includeClosed: false }, at(DEADLINE + HOUR))).cases.map((x) => x.allocationId), [c.allocationId]);

  // A note is a record and nothing else.
  for (const note of [undefined, "", "ab", 7, "x".repeat(2001)]) {
    assert.equal(await code(recordReviewNote(OPERATOR, c.allocationId, { note }, at(DEADLINE + HOUR))), "NOTE_REQUIRED");
  }
  const noted = await recordReviewNote(OPERATOR, c.allocationId, { note: "  the organizer was called  " }, at(DEADLINE + HOUR));
  assert.deepEqual(noted.steps.map((s) => [s.step, s.actorId, s.note]), [["opened", "system", null], ["noted", "operator-1", "the organizer was called"]]);
  assert.deepEqual([(await stored(c.allocationId)).reason, noted.state], ["both_not_confirmed", "in_review"]);

  // The extension: a reason, and whole hours up to the published greatest extension, which never exceeds 24.
  const extend = (body: unknown, ms = DEADLINE + 2 * HOUR) => extendReviewCase(OPERATOR, c.allocationId, body, at(ms));
  assert.equal(await code(extend({ hours: 6 })), "REASON_REQUIRED");
  for (const hours of [0, -1, 25, 1.5, "6", null]) assert.equal(await code(extend({ hours, reason: "the organizer asked for time" })), "EXTENSION_HOURS_INVALID", String(hours));
  await setConfig({ "result_confirmation.review_extension_max_hours": 12 });
  assert.equal(await code(extend({ hours: 13, reason: "the organizer asked for time" })), "EXTENSION_HOURS_INVALID");
  await setConfig({ "result_confirmation.review_extension_max_hours": 30 });
  assert.equal(await code(extend({ hours: 6, reason: "the organizer asked for time" })), "CONFIGURATION_INVALID");
  await query("DELETE FROM config_local_read_model WHERE setting_key = 'result_confirmation.review_extension_max_hours'");
  assert.equal(await code(extend({ hours: 6, reason: "the organizer asked for time" })), "CONFIGURATION_UNAVAILABLE");
  await setConfig({ "result_confirmation.review_extension_max_hours": 24 });
  // No window runs while a code cannot be asked for.
  confirmationDouble.closed = true;
  assert.equal(await code(extend({ hours: 6, reason: "the organizer asked for time" })), "CONFIRMATION_NOT_AVAILABLE");
  confirmationDouble.closed = false;
  assert.deepEqual([(await stored(c.allocationId)).reason, await steps(c.allocationId), (await events("allocation.confirmation_deadline_extended", c.opportunityId)).length],
    ["both_not_confirmed", ["opened", "noted"], 0]);

  const extended = await extend({ hours: 6, reason: "the organizer asked for time" });
  const ends = DEADLINE + 8 * HOUR;
  assert.deepEqual([extended.state, extended.confirmDeadline, extended.extension], ["extended", iso(ends), { extendedAt: iso(DEADLINE + 2 * HOUR), hours: 6, endsAt: iso(ends), operatorId: "operator-1" }]);
  const after = await stored(c.allocationId);
  assert.deepEqual([after.status, after.suspended, after.reason, after.expires?.getTime()], ["provisional", null, null, ends]);
  const [told] = await events("allocation.confirmation_deadline_extended", c.opportunityId);
  assert.deepEqual(told, {
    allocation_id: c.allocationId, opportunity_id: c.opportunityId, previous_deadline: iso(DEADLINE), confirm_deadline: iso(ends),
    disruption_id: null, reason: "review_extension", participant_party_id: c.winnerPartyId, organizer_party_id: c.organizerPartyId,
  });
  assert.equal(await count("scheduled_job WHERE job_type = $1 AND status = 'pending' AND payload->>'expires_at' = $2", [RESERVATION_JOB, iso(ends)]), 1);
  // Extended once: while the window runs there is nothing to extend.
  assert.equal(await code(extend({ hours: 1, reason: "once more" }, DEADLINE + 3 * HOUR)), "REVIEW_NOT_OPEN");

  // Both sides confirm inside the extended window, themselves: the transaction is established.
  await confirmAsWinner(c.bidder, c.opportunityId, c.allocationId, DEADLINE + 3 * HOUR);
  await confirmSetAsOrganizer(c.opportunityId, DEADLINE + 4 * HOUR);
  assert.equal((await stored(c.allocationId)).status, "finalized");
  const done = await getReviewCase(c.allocationId, at(DEADLINE + 5 * HOUR));
  assert.deepEqual([done.state, done.remainingSeconds, done.establishedAt !== null], ["established", null, true]);
  assert.deepEqual((await listReviewCases({ includeClosed: false }, at(DEADLINE + 5 * HOUR))).cases, []);
  // The limit of a resolved case records nothing.
  await runReviewLimit(await lease(REVIEW_LIMIT_JOB, c.opportunityId, "w1", { allocation_id: c.allocationId }), "w1", at(LIMIT));
  assert.deepEqual([(await getReviewCase(c.allocationId, at(LIMIT))).limitPassedAt, await steps(c.allocationId)], [null, ["opened", "noted", "extended"]]);
});

test("review D-323: the extension never ends after the limit; a second silence returns the case without another extension; at the limit the case is closed without a reserve, a transaction or a debt (D-353)", async () => {
  const c = await selected();
  await confirmAsWinner(c.bidder, c.opportunityId, c.allocationId, END + HOUR);
  await lapseUnconfirmed(c.opportunityId, c.allocationId);
  assert.equal((await stored(c.allocationId)).reason, "organizer_not_confirmed");
  // 24 hours asked 8 hours before the limit: the window ends at the limit.
  const extended = await extendReviewCase(OPERATOR, c.allocationId, { hours: 24, reason: "the organizer is reachable tomorrow" }, at(LIMIT - 8 * HOUR));
  assert.deepEqual([extended.confirmDeadline, extended.extension?.endsAt, extended.limitAt], [iso(LIMIT), iso(LIMIT), iso(LIMIT)]);

  // The organizer stays silent: the case is back in review, the same case with the same limit.
  assert.equal(await windowEnd(c.opportunityId, c.allocationId), LIMIT);
  assert.deepEqual([(await stored(c.allocationId)).reason, await steps(c.allocationId), await count("confirmation_review")], ["organizer_not_confirmed", ["opened", "extended", "returned"], 1]);
  assert.equal(await count("scheduled_job WHERE job_type = $1", [REVIEW_LIMIT_JOB]), 1);
  assert.equal(await code(extendReviewCase(OPERATOR, c.allocationId, { hours: 1, reason: "once more" }, at(LIMIT - HOUR))), "REVIEW_ALREADY_EXTENDED");

  // The limit closes the case: recorded once, the winner released. The winner had confirmed and the
  // organizer never did: no transaction, no debt, no invoice, and the competition ends for that cause.
  const limitJob = await lease(REVIEW_LIMIT_JOB, c.opportunityId, "w1", { allocation_id: c.allocationId });
  await runReviewLimit(limitJob, "w1", at(LIMIT));
  const passed = await getReviewCase(c.allocationId, at(LIMIT + HOUR));
  assert.deepEqual([passed.state, passed.limitPassedAt, passed.remainingSeconds, passed.releasedAt, passed.releaseReason],
    ["released", iso(LIMIT), null, iso(LIMIT), "organizer_not_confirmed"]);
  assert.deepEqual([(await stored(c.allocationId)).status, (await events("allocation.released", c.opportunityId)).map((e) => e.reason), await steps(c.allocationId)],
    ["released", ["organizer_not_confirmed"], ["opened", "extended", "returned", "limit_passed"]]);
  assert.equal(await count("scheduled_job WHERE job_id = $1 AND status = 'succeeded'", [limitJob.jobId]), 1);
  assert.deepEqual(
    [await count("allocation"), (await events("reserve.invited")).length, await count("fee_debt"), await count("invoice"), await count("allocation WHERE established_at IS NOT NULL")],
    [1, 0, 0, 0, 0]);
  assert.deepEqual(
    await query("SELECT outcome, outcome_reason FROM competition_opportunity WHERE opportunity_id = $1", [c.opportunityId]),
    [{ outcome: "closed_no_winner", outcome_reason: "organizer_not_confirmed" }]);

  // A closed case takes no cancellation; the input is still checked first.
  assert.equal(await code(cancelReviewCase(OPERATOR, c.allocationId, {})), "REASON_REQUIRED");
  assert.equal(await code(cancelReviewCase(OPERATOR, c.allocationId, { reason: "the organizer cannot be reached" })), "REVIEW_NOT_OPEN");
  assert.equal(await code(cancelReviewCase(OPERATOR, "x", { reason: "the organizer cannot be reached" })), "NOT_FOUND");
  assert.deepEqual([(await steps(c.allocationId)).length, (await events("allocation.released", c.opportunityId)).length], [4, 1]);
});

test("review D-353: a cancelled case invites no reserve and its quantity is offered to nobody later; a case with an open window is not cancelled and its limit waits for the end of that window", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const c = await publish();
  const bidders: Actor[] = [];
  // 60 and 40 fill the 100 on offer; the third and the fourth offer are reserves.
  for (const [i, [price, quantity]] of [["1400", "60"], ["1300", "40"], ["1200", "40"], ["1100", "40"]].entries()) {
    bidders.push(actor());
    const result = await submitOffer(bidders[i], offerBody(c.opportunityId, price, quantity), at(START + 60_000 + i));
    assert.equal((result.body as { status?: string }).status, "accepted", JSON.stringify(result.body));
  }
  await runCompetitionEnd(await lease(END_JOB, c.opportunityId), "w1", at(END));
  const rows = () => query<{ allocation_id: string; quantity: string; status: string; release_reason: string | null; reserve: boolean }>(
    `SELECT allocation_id, accepted_quantity::float8::text AS quantity, status, release_reason, is_reserve_invitation AS reserve
       FROM allocation WHERE opportunity_id = $1 ORDER BY created_at, rank_at_selection`, [c.opportunityId]);
  const [a, b] = (await rows()).map((r) => r.allocation_id);
  // Nobody confirms: each allocation is suspended with its own case.
  await lapseUnconfirmed(c.opportunityId, a);
  await lapseUnconfirmed(c.opportunityId, b);
  assert.deepEqual([await count("confirmation_review"), (await rows()).length], [2, 2]);

  // b gets its extension, ending at the limit. While that window is open b takes no cancellation.
  await extendReviewCase(OPERATOR, b, { hours: 2, reason: "the organizer asked for time" }, at(LIMIT - HOUR));
  assert.equal(await code(cancelReviewCase(OPERATOR, b, { reason: "the organizer cannot be reached" }, at(LIMIT - HOUR))), "REVIEW_NOT_OPEN");

  // a is cancelled by the reviewer: released, nobody invited, its limit job gone, the reason in the record.
  const cancelled = await cancelReviewCase(OPERATOR, a, { reason: "the organizer cannot be reached" }, at(LIMIT - HOUR));
  const last = cancelled.steps[cancelled.steps.length - 1];
  assert.deepEqual([cancelled.state, cancelled.releaseReason, cancelled.releasedAt, cancelled.limitPassedAt, last.step, last.actorId, last.note],
    ["released", "organizer_not_confirmed", iso(LIMIT - HOUR), null, "cancelled", OPERATOR.operatorId, "the organizer cannot be reached"]);
  assert.deepEqual((await rows()).map((r) => [r.status, r.release_reason]), [["released", "organizer_not_confirmed"], ["provisional", null]]);
  assert.deepEqual(
    [(await events("reserve.invited")).length, await count("scheduled_job WHERE job_type = $1 AND status = 'pending' AND payload @> $2::jsonb", [REVIEW_LIMIT_JOB, JSON.stringify({ allocation_id: a })])],
    [0, 0]);
  assert.equal(await code(cancelReviewCase(OPERATOR, a, { reason: "the organizer cannot be reached" }, at(LIMIT - HOUR))), "REVIEW_NOT_OPEN");
  // No party is part of what the command answers.
  assert.equal(bidders.some((x) => JSON.stringify(cancelled).includes(x.partyId)) || JSON.stringify(cancelled).includes(c.organizerPartyId), false);

  // The organizer confirms b inside the extension. The limit of b arrives while its window is still
  // open: the limit job waits and records nothing.
  await confirmSetAsOrganizer(c.opportunityId, LIMIT - HOUR / 2);
  const waiting = await lease(REVIEW_LIMIT_JOB, c.opportunityId, "w1", { allocation_id: b });
  await runReviewLimit(waiting, "w1", at(LIMIT));
  assert.deepEqual(
    [await count("scheduled_job WHERE job_id = $1 AND status = 'pending' AND run_at = $2", [waiting.jobId, iso(LIMIT + 60_000)]), (await rows())[1].status, await steps(b)],
    [1, "provisional", ["opened", "extended"]]);

  // The winner of b stayed silent: the ordinary release. The reserve is invited for the 40 of b only;
  // the 60 of a stay unallocated, so the fourth offer is not invited.
  assert.equal(await windowEnd(c.opportunityId, b), LIMIT);
  assert.deepEqual((await rows()).map((r) => [r.quantity, r.status, r.release_reason, r.reserve]),
    [["60", "released", "organizer_not_confirmed", false], ["40", "released", "response_deadline_expired", false], ["40", "provisional", null, true]]);
  assert.equal((await events("reserve.invited")).length, 1);
  await runReviewLimit(await lease(REVIEW_LIMIT_JOB, c.opportunityId, "w1", { allocation_id: b }), "w1", at(LIMIT + 60_000));
  assert.deepEqual([await steps(b), await count("scheduled_job WHERE job_type = $1 AND status = 'pending'", [REVIEW_LIMIT_JOB])], [["opened", "extended"], 0]);

  // The reserve is established and the competition closes with the 60 of a unallocated.
  const reserve = (await rows())[2].allocation_id;
  await confirmAsWinner(bidders[2], c.opportunityId, reserve, LIMIT + HOUR);
  await confirmSetAsOrganizer(c.opportunityId, LIMIT + HOUR);
  const closed = await events("competition.closed_allocated", c.opportunityId);
  assert.deepEqual([closed.length, Number(closed[0].allocated_quantity), Number(closed[0].remaining_quantity)], [1, 40, 60]);
  assert.deepEqual([(await rows()).length, (await rows())[2].status], [3, "finalized"]);
});

test("review D-353: closing a case does not drop quantity that another allocation freed earlier and that still waits for its reserve", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const c = await publish();
  for (const [i, [price, quantity]] of [["1400", "60"], ["1300", "40"], ["1200", "60"]].entries()) {
    const result = await submitOffer(actor(), offerBody(c.opportunityId, price, quantity), at(START + 60_000 + i));
    assert.equal((result.body as { status?: string }).status, "accepted", JSON.stringify(result.body));
  }
  await runCompetitionEnd(await lease(END_JOB, c.opportunityId), "w1", at(END));
  const rows = () => query<{ allocation_id: string; quantity: string; status: string; release_reason: string | null; reserve: boolean }>(
    `SELECT allocation_id, accepted_quantity::float8::text AS quantity, status, release_reason, is_reserve_invitation AS reserve
       FROM allocation WHERE opportunity_id = $1 ORDER BY created_at, rank_at_selection`, [c.opportunityId]);
  const [a, b] = (await rows()).map((r) => r.allocation_id);
  await lapseUnconfirmed(c.opportunityId, b);
  // The state a held reserve fill leaves behind: a was released by the ordinary rule, its 60 are
  // free, no reserve was invited yet and the competition waits on a hold.
  await query(
    `UPDATE allocation SET status = 'released', released_at = $2, release_reason = 'response_deadline_expired', reservation_expires_at = NULL, updated_at = $2
      WHERE allocation_id = $1`, [a, iso(DEADLINE)]);
  await query("UPDATE competition_opportunity SET finalization_hold_reason = 'tiered_ledger_history_incomplete' WHERE opportunity_id = $1", [c.opportunityId]);

  await cancelReviewCase(OPERATOR, b, { reason: "the organizer cannot be reached" }, at(DEADLINE + HOUR));
  // The 60 of a go to the reserve; the 40 of b stay unallocated; the competition is not closed.
  assert.deepEqual((await rows()).map((r) => [r.quantity, r.status, r.release_reason, r.reserve]),
    [["60", "released", "response_deadline_expired", false], ["40", "released", "organizer_not_confirmed", false], ["60", "provisional", null, true]]);
  assert.deepEqual(
    await query("SELECT outcome, finalization_hold_reason FROM competition_opportunity WHERE opportunity_id = $1", [c.opportunityId]),
    [{ outcome: "allocating", finalization_hold_reason: null }]);
  assert.equal((await events("reserve.invited", c.opportunityId)).length, 1);
});

test("review D-353: under a limit of winners a closed case keeps its place, so quantity left free by the limit reaches no reserve; a reserve owed to an ordinary release is still invited", async () => {
  const start = async (winners: number, offers: Array<[string, string]>) => {
    await resetDb();
    await setConfig(DEFAULT_CONFIG);
    const c = await publish({ max_winner_count: winners });
    for (const [i, [price, quantity]] of offers.entries()) {
      const result = await submitOffer(actor(), offerBody(c.opportunityId, price, quantity), at(START + 60_000 + i));
      assert.equal((result.body as { status?: string }).status, "accepted", JSON.stringify(result.body));
    }
    await runCompetitionEnd(await lease(END_JOB, c.opportunityId), "w1", at(END));
    const rows = () => query<{ allocation_id: string; status: string; release_reason: string | null; reserve: boolean }>(
      `SELECT allocation_id, status, release_reason, is_reserve_invitation AS reserve
         FROM allocation WHERE opportunity_id = $1 ORDER BY created_at, rank_at_selection`, [c.opportunityId]);
    return { c, rows };
  };

  // One winner allowed: 50 of the 100 are free only because of the limit. Closing the winner's case invites nobody.
  const one = await start(1, [["1400", "50"], ["1300", "50"]]);
  const [only] = await one.rows();
  assert.equal((await one.rows()).length, 1);
  await lapseUnconfirmed(one.c.opportunityId, only.allocation_id);
  await cancelReviewCase(OPERATOR, only.allocation_id, { reason: "the organizer cannot be reached" }, at(DEADLINE + HOUR));
  assert.deepEqual((await one.rows()).map((r) => [r.status, r.release_reason]), [["released", "organizer_not_confirmed"]]);
  assert.deepEqual([(await events("reserve.invited")).length, await count("fee_debt"), await count("invoice")], [0, 0, 0]);

  // Two winners allowed. The first case is closed (D-353); afterwards the second winner alone stays silent,
  // an ordinary release: its 50 go to the next reserve, and only to one, because the closed case keeps its place.
  const two = await start(2, [["1400", "50"], ["1300", "50"], ["1200", "50"], ["1100", "50"]]);
  const [a, b] = await two.rows();
  assert.equal((await two.rows()).length, 2);
  await lapseUnconfirmed(two.c.opportunityId, a.allocation_id);
  await cancelReviewCase(OPERATOR, a.allocation_id, { reason: "the organizer cannot be reached" }, at(DEADLINE));
  assert.deepEqual([(await two.rows()).length, (await events("reserve.invited")).length], [2, 0]);
  await lapseUnconfirmed(two.c.opportunityId, b.allocation_id, DEADLINE - HOUR);
  const after = await two.rows();
  assert.deepEqual(after.map((r) => [r.status, r.reserve]), [["released", false], ["released", false], ["provisional", true]]);
  assert.deepEqual([after[0].release_reason, after[1].release_reason === "organizer_not_confirmed"], ["organizer_not_confirmed", false]);
  assert.equal((await events("reserve.invited")).length, 1);
});

test("review D-323: only the winner silent at the end of the extension is the ordinary release; without a usable published limit nothing is suspended; the record cannot be rewritten", async () => {
  const c = await selected();
  await lapseUnconfirmed(c.opportunityId, c.allocationId);
  await extendReviewCase(OPERATOR, c.allocationId, { hours: 2, reason: "both parties asked for time" }, at(DEADLINE + HOUR));
  await confirmSetAsOrganizer(c.opportunityId, DEADLINE + 2 * HOUR);
  assert.equal(await windowEnd(c.opportunityId, c.allocationId), DEADLINE + 3 * HOUR);
  const released = await stored(c.allocationId);
  assert.deepEqual([released.status, released.release_reason], ["released", "response_deadline_expired"]);
  const closed = await getReviewCase(c.allocationId, at(DEADLINE + 4 * HOUR));
  assert.deepEqual([closed.state, closed.releaseReason, await steps(c.allocationId)], ["released", "response_deadline_expired", ["opened", "extended"]]);
  assert.equal(await code(extendReviewCase(OPERATOR, c.allocationId, { hours: 1, reason: "once more" }, at(DEADLINE + 4 * HOUR))), "REVIEW_NOT_OPEN");
  assert.equal(await code(cancelReviewCase(OPERATOR, c.allocationId, { reason: "already released" })), "REVIEW_NOT_OPEN");

  // No limit, or one above the 48 hours of the decision: the window end fails and is tried again; nothing is suspended meanwhile.
  const d = await selected();
  const again = async () => {
    await query("UPDATE scheduled_job SET status = 'pending', lease_owner = NULL, lease_expires_at = NULL WHERE job_type = $1 AND aggregate_id = $2 AND status = 'leased'", [RESERVATION_JOB, d.opportunityId]);
    return runReservationExpiry(await lease(RESERVATION_JOB, d.opportunityId, "w1", { allocation_id: d.allocationId }), "w1", at(DEADLINE));
  };
  await query("DELETE FROM config_local_read_model WHERE setting_key = 'result_confirmation.review_limit_hours'");
  assert.equal(await code(again()), "CONFIGURATION_UNAVAILABLE");
  await setConfig({ "result_confirmation.review_limit_hours": 72 });
  assert.equal(await code(again()), "CONFIGURATION_INVALID");
  assert.deepEqual([(await stored(d.allocationId)).suspended, await count("confirmation_review WHERE allocation_id = $1", [d.allocationId])], [null, 0]);
  // A lower published limit is taken as it is, with the version it came from.
  await setConfig({ "result_confirmation.review_limit_hours": 36 });
  await again();
  const [short] = await query<{ limit_at: Date; limit_hours: number; config_version_id: string }>("SELECT limit_at, limit_hours, config_version_id FROM confirmation_review WHERE allocation_id = $1", [d.allocationId]);
  const [published] = await query<{ config_version_id: string }>("SELECT config_version_id FROM config_local_read_model WHERE setting_key = 'result_confirmation.review_limit_hours'");
  assert.deepEqual([short.limit_at.getTime(), short.limit_hours, short.config_version_id], [DEADLINE + 36 * HOUR, 36, String(published.config_version_id)]);
  // A later change of the published limit moves no open case, and a late reviewer gets no extension past it.
  await setConfig({ "result_confirmation.review_limit_hours": 48 });
  assert.equal((await getReviewCase(d.allocationId, at(DEADLINE + HOUR))).limitAt, iso(DEADLINE + 36 * HOUR));
  assert.equal(await code(extendReviewCase(OPERATOR, d.allocationId, { hours: 1, reason: "too late" }, at(DEADLINE + 36 * HOUR))), "REVIEW_LIMIT_PASSED");

  // The record: a case is never removed, its opening and limit never change, and a step is never rewritten.
  const sql = (text: string) => query(text, [d.allocationId]).then(() => "ok", (e: Error) => e.message);
  assert.match(await sql("UPDATE confirmation_review SET limit_at = limit_at + interval '1 hour' WHERE allocation_id = $1"), /cannot be changed/);
  assert.match(await sql("UPDATE confirmation_review SET opening_reason = 'organizer_not_confirmed' WHERE allocation_id = $1"), /cannot be changed/);
  assert.match(await sql("DELETE FROM confirmation_review WHERE allocation_id = $1"), /never removed/);
  assert.match(await sql("UPDATE confirmation_review_step SET actor_id = 'other' WHERE allocation_id = $1"), /cannot be changed or removed/);
  assert.match(await sql("DELETE FROM confirmation_review_step WHERE allocation_id = $1"), /cannot be changed or removed/);
});

test("review D-323: an extended window held while no code can be asked for starts again with its own hours, never past the limit; held past the limit it returns to review", async () => {
  const c = await selected();
  await lapseUnconfirmed(c.opportunityId, c.allocationId);
  await extendReviewCase(OPERATOR, c.allocationId, { hours: 6, reason: "the organizer asked for time" }, at(DEADLINE + 2 * HOUR));
  const first = DEADLINE + 8 * HOUR;
  const held = async () => (await query<{ held: Date | null }>("SELECT confirmation_window_held_at AS held FROM allocation WHERE allocation_id = $1", [c.allocationId]))[0].held;
  /** The window-end job of the allocation, run at `ms` with the code routes closed or open. */
  const run = async (ms: number, closed: boolean) => {
    confirmationDouble.closed = closed;
    await runReservationExpiry(await lease(RESERVATION_JOB, c.opportunityId, "w1", { allocation_id: c.allocationId }), "w1", at(ms));
  };
  const extended = async () => (await events("allocation.confirmation_deadline_extended", c.opportunityId)).map((e) => [e.reason, e.confirm_deadline]);

  // Closed at the end of the extension: the window is held, nothing lapses.
  await run(first, true);
  assert.deepEqual([(await held())?.getTime(), (await stored(c.allocationId)).suspended, (await stored(c.allocationId)).expires?.getTime()], [first, null, first]);
  // Open again ten hours later: the six hours of the extension from now, not the ordinary 24.
  await run(first + 10 * HOUR, false);
  const second = first + 16 * HOUR;
  assert.deepEqual([await held(), (await stored(c.allocationId)).expires?.getTime()], [null, second]);
  assert.deepEqual(await extended(), [["review_extension", iso(first)], ["confirmation_not_available", iso(second)]]);
  assert.deepEqual(await steps(c.allocationId), ["opened", "extended", "window_restarted"]);

  // Held again and opened two hours before the limit: the window ends at the limit.
  await run(second, true);
  await run(LIMIT - 2 * HOUR, false);
  assert.deepEqual([await held(), (await stored(c.allocationId)).expires?.getTime()], [null, LIMIT]);
  assert.equal((await getReviewCase(c.allocationId, at(LIMIT - HOUR))).confirmDeadline, iso(LIMIT));

  // Held at the limit and opened after it: no window any more; the case is back in review.
  await run(LIMIT, true);
  await run(LIMIT + 5 * HOUR, false);
  const back = await stored(c.allocationId);
  assert.deepEqual([await held(), back.status, back.suspended?.getTime(), back.reason, back.expires?.getTime()], [null, "provisional", LIMIT + 5 * HOUR, "both_not_confirmed", LIMIT]);
  assert.deepEqual(await steps(c.allocationId), ["opened", "extended", "window_restarted", "window_restarted", "returned"]);
  assert.equal((await extended()).length, 3);
  assert.equal((await events("allocation.confirmation_suspended", c.opportunityId)).length, 2);
  assert.equal(await count("scheduled_job WHERE job_type = $1 AND status = 'pending'", [RESERVATION_JOB]), 0);
  assert.equal(await code(extendReviewCase(OPERATOR, c.allocationId, { hours: 1, reason: "once more" }, at(LIMIT + 6 * HOUR))), "REVIEW_ALREADY_EXTENDED");

  // Only the winner silent when the hold ends past the limit: the ordinary release, not a review.
  const d = await selected();
  const heldPastLimit = async (opportunityId: string, allocationId: string) => {
    for (const [ms, closed] of [[first, true], [LIMIT + 5 * HOUR, false]] as Array<[number, boolean]>) {
      confirmationDouble.closed = closed;
      await runReservationExpiry(await lease(RESERVATION_JOB, opportunityId, "w1", { allocation_id: allocationId }), "w1", at(ms));
    }
  };
  await lapseUnconfirmed(d.opportunityId, d.allocationId);
  await extendReviewCase(OPERATOR, d.allocationId, { hours: 6, reason: "the organizer asked for time" }, at(DEADLINE + 2 * HOUR));
  await confirmSetAsOrganizer(d.opportunityId, DEADLINE + 3 * HOUR);
  await heldPastLimit(d.opportunityId, d.allocationId);
  const released = await stored(d.allocationId);
  assert.deepEqual([released.status, released.release_reason, released.suspended, released.reason], ["released", "response_deadline_expired", null, null]);
  assert.deepEqual(await steps(d.allocationId), ["opened", "extended"]);
  assert.equal((await events("allocation.confirmation_suspended", d.opportunityId)).length, 1);

  // A code identity verified inside the extension, whose answer was lost, is recorded when the hold ends
  // past the limit: with the organizer's confirmation nothing is suspended and nothing is released.
  const e = await selected();
  await lapseUnconfirmed(e.opportunityId, e.allocationId);
  await extendReviewCase(OPERATOR, e.allocationId, { hours: 6, reason: "the organizer asked for time" }, at(DEADLINE + 2 * HOUR));
  await confirmSetAsOrganizer(e.opportunityId, DEADLINE + 3 * HOUR);
  confirmationDouble.nowMs = DEADLINE + 4 * HOUR;
  const issued = (await requestParticipantCode(e.bidder, e.opportunityId, e.allocationId, at(DEADLINE + 4 * HOUR))) as { requestId: string };
  await confirmationDouble.port.check({ confirmationId: e.allocationId, role: "winner", partyId: e.bidder.partyId, accountId: e.bidder.accountId, requestId: issued.requestId, code: TEST_CODE });
  await heldPastLimit(e.opportunityId, e.allocationId);
  const kept = await stored(e.allocationId);
  const [confirmed] = await query<{ confirmed_at: Date | null }>("SELECT confirmed_at FROM allocation WHERE allocation_id = $1", [e.allocationId]);
  assert.deepEqual([kept.suspended, kept.release_reason, confirmed.confirmed_at?.getTime()], [null, null, DEADLINE + 4 * HOUR]);
  assert.equal((await events("allocation.confirmation_suspended", e.opportunityId)).length, 1);
  assert.equal(await count("result_confirmation WHERE side = 'participant' AND request_id IS NULL"), 1);

  // The record cannot be emptied either.
  for (const table of ["confirmation_review", "confirmation_review_step"]) {
    assert.match(await query(`TRUNCATE ${table} CASCADE`).then(() => "ok", (e: Error) => e.message), /cannot be truncated/, table);
  }
});
