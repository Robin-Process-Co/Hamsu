import assert from "node:assert/strict";
import { END_JOB, RESERVATION_JOB, runCompetitionEnd } from "../../src/competition/closure";
import {
  cancelReviewCase, extendReviewCase, getReviewCase, listReviewCases, recordReviewNote, REVIEW_LIMIT_JOB, REVIEW_RELEASE_DECIDED, runReviewLimit,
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
    // The tests of the commands run where the environment's own gates decide: nobody is asked, the mark is false.
    synthetic_test: false,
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

test("review D-323: the extension never ends after the limit; a second silence returns the case without another extension; at the limit nothing is released and the cancellation is refused", async () => {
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

  // The limit: recorded once; nothing is released while what follows the release is not decided.
  assert.equal(REVIEW_RELEASE_DECIDED, false);
  const limitJob = await lease(REVIEW_LIMIT_JOB, c.opportunityId, "w1", { allocation_id: c.allocationId });
  await runReviewLimit(limitJob, "w1", at(LIMIT));
  const passed = await getReviewCase(c.allocationId, at(LIMIT + HOUR));
  assert.deepEqual([passed.state, passed.limitPassedAt, passed.remainingSeconds, passed.releasedAt], ["in_review", iso(LIMIT), 0, null]);
  assert.deepEqual([(await stored(c.allocationId)).status, (await events("allocation.released", c.opportunityId)).length, await steps(c.allocationId)],
    ["provisional", 0, ["opened", "extended", "returned", "limit_passed"]]);
  assert.equal(await count("scheduled_job WHERE job_id = $1 AND status = 'succeeded'", [limitJob.jobId]), 1);

  // The cancellation checks its input and the state, and is then refused: nothing released, nothing recorded.
  assert.equal(await code(cancelReviewCase(OPERATOR, c.allocationId, {})), "REASON_REQUIRED");
  assert.equal(await code(cancelReviewCase(OPERATOR, c.allocationId, { reason: "the organizer cannot be reached" })), "REVIEW_CLOSE_NOT_AVAILABLE");
  assert.equal(await code(cancelReviewCase(OPERATOR, "x", { reason: "the organizer cannot be reached" })), "NOT_FOUND");
  assert.deepEqual([(await stored(c.allocationId)).status, (await steps(c.allocationId)).length, (await events("allocation.released", c.opportunityId)).length], ["provisional", 4, 0]);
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

test("review D-362: where only test accounts may act, a note, an extension and a cancellation go on only when both parties of the case are listed test accounts now", async () => {
  const c = await selected();
  await lapseUnconfirmed(c.opportunityId, c.allocationId);
  const { setPartyTestStandingPort } = await import("../../src/infra/party-test-standing-port");
  const environment = process.env.HAMSU_APP_ENV;
  const asked: string[] = [];
  let listed: Set<string> | "down" = new Set();
  setPartyTestStandingPort({
    async isTestParty(partyId) {
      asked.push(partyId);
      if (listed === "down") throw new Error("identity is down");
      return listed.has(partyId);
    },
  });
  const commands = () => Promise.all([
    code(recordReviewNote(OPERATOR, c.allocationId, { note: "called both sides" }, at(DEADLINE + HOUR))),
    code(extendReviewCase(OPERATOR, c.allocationId, { reason: "a documented outage", hours: 1 }, at(DEADLINE + 2 * HOUR))),
    code(cancelReviewCase(OPERATOR, c.allocationId, { reason: "closed by the operator" })),
  ]);
  try {
    // Stage, an environment without a name and one with an unknown name: the same rule.
    for (const name of ["stage", undefined, "other"]) {
      if (name === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = name;
      // Nobody listed, only the winner, only the organizer: one party that is not a test account is enough.
      for (const known of [[], [c.winnerPartyId], [c.organizerPartyId]]) {
        listed = new Set(known);
        assert.deepEqual(await commands(), Array(3).fill("SYNTHETIC_ACCOUNT_REQUIRED"), `${name} ${known.length}`);
      }
      listed = "down";
      assert.deepEqual(await commands(), Array(3).fill("SYNTHETIC_STANDING_UNAVAILABLE"), String(name));
    }
    assert.deepEqual(await steps(c.allocationId), ["opened"]);
    assert.deepEqual([...new Set(asked)].sort(), [c.winnerPartyId, c.organizerPartyId].sort());
    // The read of the case is not a command.
    assert.equal((await getReviewCase(c.allocationId, at(DEADLINE + HOUR))).state, "in_review");
    process.env.HAMSU_APP_ENV = "stage";
    listed = new Set([c.winnerPartyId, c.organizerPartyId]);
    assert.equal(await code(recordReviewNote(OPERATOR, c.allocationId, { note: "called both sides" }, at(DEADLINE + HOUR))), "ok");
    assert.deepEqual(await steps(c.allocationId), ["opened", "noted"]);
    // With both parties listed the other two commands reach their own rules: the cancellation its own refusal, the extension its effect.
    assert.equal(await code(cancelReviewCase(OPERATOR, c.allocationId, { reason: "closed by the operator" })), "REVIEW_CLOSE_NOT_AVAILABLE");
    assert.equal(await code(extendReviewCase(OPERATOR, c.allocationId, { reason: "a documented outage", hours: 1 }, at(DEADLINE + 2 * HOUR))), "ok");
    assert.deepEqual(await steps(c.allocationId), ["opened", "noted", "extended"]);
    // Where the environment's own gates decide, nothing is asked.
    asked.length = 0;
    process.env.HAMSU_APP_ENV = "development";
    assert.equal(await code(recordReviewNote(OPERATOR, c.allocationId, { note: "a second note" }, at(DEADLINE + 2 * HOUR))), "ok");
    assert.equal(asked.length, 0);
  } finally {
    setPartyTestStandingPort(null);
    if (environment === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = environment;
  }
});
