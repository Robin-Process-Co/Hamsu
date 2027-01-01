import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { END_JOB, runCompetitionEnd } from "../../src/competition/closure";
import { confirmAsWinner, confirmSetAsOrganizer } from "./helpers";
import { announceCancellationRecipients, onOpportunityActivated, onOpportunityCancelled, onOpportunityPublished } from "../../src/competition/events";
import { submitOffer, withdrawOffer } from "../../src/competition/offers";
import { getPool, query, withTransaction } from "../../src/infra/db";
import { getCompetitionState } from "../../src/competition/queries";
import type { Envelope } from "../../src/infra/outbox";
import { test } from "../harness";
import { activate, actor, at, DEFAULT_CONFIG, END, events, lease, offerBody, publish, publishedEvent, resetDb, setConfig, START } from "./helpers";

const MID = START + 60_000;
const HOUR = 3_600_000;

const event = (eventType: string, opportunityId: string, payload: Record<string, unknown> = {}): Envelope => ({
  event_id: randomUUID(), event_type: eventType, timestamp: new Date().toISOString(), aggregate_id: opportunityId,
  actor_id: "system", anonymous_alias: null, correlation_id: null, schema_version: 1,
  payload: { opportunity_id: opportunityId, ...payload },
});
const readModel = async (opportunityId: string) =>
  (await query<{ phase: string; rule_version: string; lock_version: string }>(
    `SELECT co.phase, co.rule_version, l.lock_version::text
       FROM competition_opportunity co JOIN competition_lock l USING (opportunity_id) WHERE co.opportunity_id = $1`,
    [opportunityId],
  ))[0];
const pendingJobs = async (opportunityId: string) =>
  Number((await query<{ n: string }>("SELECT count(*)::text AS n FROM scheduled_job WHERE aggregate_id = $1 AND status = 'pending'", [opportunityId]))[0].n);

// The "apply once" marker in Redis expires. These tests deliver the same event again with no marker in
// the way, as after its expiry: the handler itself has to leave the second delivery without effect.
test("event repeats without the marker: an activation, a cancellation and a signed commitment delivered again change nothing", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);

  // opportunity.activated
  const activatedOpportunity = await publish({}, false);
  const activation = event("opportunity.activated", activatedOpportunity.opportunityId, { rule_version: "competition-v2", activated_at: new Date(START).toISOString() });
  await onOpportunityActivated(activation);
  const afterActivation = await readModel(activatedOpportunity.opportunityId);
  assert.deepEqual([afterActivation.phase, afterActivation.rule_version], ["open", "competition-v2"]);
  await onOpportunityActivated(activation);
  assert.deepEqual(await readModel(activatedOpportunity.opportunityId), afterActivation);

  // opportunity.cancelled, with an offer and an end job in place
  const cancelledOpportunity = await publish({ withdrawal_deadline: new Date(START + 600_000).toISOString() });
  const bidder = actor();
  assert.equal(((await submitOffer(bidder, offerBody(cancelledOpportunity.opportunityId, "1300", "60"), at(MID))).body as { status?: string }).status, "accepted");
  const cancellation = event("opportunity.cancelled", cancelledOpportunity.opportunityId);
  // TD-036: a party whose offer is no longer effective is not a participant to tell.
  const left = actor();
  assert.equal(((await submitOffer(left, offerBody(cancelledOpportunity.opportunityId, "1350", "20"), at(MID))).body as { status?: string }).status, "accepted");
  await withdrawOffer(left, cancelledOpportunity.opportunityId, at(MID + 1000));
  await onOpportunityCancelled(cancellation);
  const afterCancellation = await readModel(cancelledOpportunity.opportunityId);
  assert.equal(afterCancellation.phase, "cancelled");
  const recipients = await events("competition.cancellation_recipients", cancelledOpportunity.opportunityId);
  assert.deepEqual(
    recipients.map((e) => [e.opportunity_id, e.page, e.page_count, e.participant_party_ids]),
    [[cancelledOpportunity.opportunityId, 1, 1, [bidder.partyId]]],
  );
  assert.equal(Number.isNaN(Date.parse(String(recipients[0].cancelled_at))), false);
  assert.equal(await pendingJobs(cancelledOpportunity.opportunityId), 0);
  const closedAt = await query("SELECT closed_at, updated_at FROM competition_opportunity WHERE opportunity_id = $1", [cancelledOpportunity.opportunityId]);
  await onOpportunityCancelled(cancellation);
  assert.deepEqual(await readModel(cancelledOpportunity.opportunityId), afterCancellation);
  assert.deepEqual(await query("SELECT closed_at, updated_at FROM competition_opportunity WHERE opportunity_id = $1", [cancelledOpportunity.opportunityId]), closedAt);
  // The repeated delivery names nobody again.
  assert.equal((await events("competition.cancellation_recipients", cancelledOpportunity.opportunityId)).length, 1);
  // Pages: every holder once, in pages of the stated size; a competition without offers produces no event.
  const crowded = await publish();
  const holders: string[] = [];
  for (const price of ["1300", "1350", "1400", "1450", "1500"]) {
    const holder = actor();
    holders.push(holder.partyId);
    assert.equal(((await submitOffer(holder, offerBody(crowded.opportunityId, price, "10"), at(MID))).body as { status?: string }).status, "accepted");
  }
  assert.equal(await withTransaction((db) => announceCancellationRecipients(db, crowded.opportunityId, new Date(MID).toISOString(), 2)), 3);
  const pages = await events("competition.cancellation_recipients", crowded.opportunityId);
  assert.deepEqual(pages.map((e) => [e.page, e.page_count, (e.participant_party_ids as string[]).length]), [[1, 3, 2], [2, 3, 2], [3, 3, 1]]);
  assert.deepEqual(pages.flatMap((e) => e.participant_party_ids as string[]), [...holders].sort());
  const empty = await publish();
  await onOpportunityCancelled(event("opportunity.cancelled", empty.opportunityId));
  assert.deepEqual([(await readModel(empty.opportunityId)).phase, (await events("competition.cancellation_recipients", empty.opportunityId)).length], ["cancelled", 0]);
  // A late activation does not reopen a cancelled competition.
  await onOpportunityActivated(event("opportunity.activated", cancelledOpportunity.opportunityId, { rule_version: "competition-v2", activated_at: new Date(START).toISOString() }));
  assert.deepEqual(await readModel(cancelledOpportunity.opportunityId), afterCancellation);

  // Result confirmation (D-291): confirming again changes nothing.
  const signedOpportunity = await publish();
  const winner = actor();
  assert.equal(((await submitOffer(winner, offerBody(signedOpportunity.opportunityId, "1300", "100"), at(MID))).body as { status?: string }).status, "accepted");
  await runCompetitionEnd(await lease(END_JOB, signedOpportunity.opportunityId), "w1", at(END));
  const [allocation] = await query<{ allocation_id: string }>("SELECT allocation_id FROM allocation WHERE opportunity_id = $1", [signedOpportunity.opportunityId]);
  await confirmAsWinner(winner, signedOpportunity.opportunityId, allocation.allocation_id, END + HOUR);
  const allocationState = () =>
    query("SELECT status, finalized_at FROM allocation WHERE allocation_id = $1", [allocation.allocation_id]);
  // One side only: nothing is established.
  assert.equal((await allocationState())[0].status, "provisional");
  await confirmSetAsOrganizer(signedOpportunity.opportunityId, END + 2 * HOUR);
  const finalized = await allocationState();
  assert.equal(finalized[0].status, "finalized");
  const afterSigning = await readModel(signedOpportunity.opportunityId);
  await assert.rejects(confirmSetAsOrganizer(signedOpportunity.opportunityId, END + 3 * HOUR));
  await assert.rejects(confirmAsWinner(winner, signedOpportunity.opportunityId, allocation.allocation_id, END + 3 * HOUR));
  assert.deepEqual(await allocationState(), finalized);
  assert.deepEqual(await readModel(signedOpportunity.opportunityId), afterSigning);
  assert.equal((await events("allocation.established", signedOpportunity.opportunityId)).length, 1);
});

test("event repeats without the marker (TD-004): a publication delivered again, also with other content, changes no competition that has offers, was cancelled or has ended", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const snapshot = async (opportunityId: string) => ({
    model: await query(
      `SELECT phase, rule_version, base_price::text, qcap::text, end_time, source_event_id, outcome, closed_at, updated_at
         FROM competition_opportunity WHERE opportunity_id = $1`, [opportunityId]),
    lock: await query("SELECT lock_version::text FROM competition_lock WHERE opportunity_id = $1", [opportunityId]),
    offers: await query("SELECT offer_id, status, current_offer_version_id FROM offer WHERE opportunity_id = $1 ORDER BY offer_id", [opportunityId]),
    jobs: await query("SELECT job_type, status, run_at FROM scheduled_job WHERE aggregate_id = $1 ORDER BY job_type, run_at", [opportunityId]),
    allocations: await query("SELECT allocation_id, status FROM allocation WHERE opportunity_id = $1 ORDER BY allocation_id", [opportunityId]),
    feeRecords: await query("SELECT obligation_id, invoice_id FROM invoice_obligation WHERE opportunity_id = $1 ORDER BY obligation_id", [opportunityId]),
    invoices: await query("SELECT invoice_id, status FROM invoice WHERE opportunity_id = $1 ORDER BY invoice_id", [opportunityId]),
  });
  /** Delivers the same event again, then an event for the same opportunity with other terms and a later end. */
  const deliverAgain = async (opportunityId: string, organizerPartyId: string, first: ReturnType<typeof publishedEvent>) => {
    const before = await snapshot(opportunityId);
    await onOpportunityPublished(first);
    await onOpportunityPublished(publishedEvent(opportunityId, organizerPartyId, { base_price: "2000", qcap: "500", end_time: new Date(END + 24 * HOUR).toISOString() }));
    assert.deepEqual(await snapshot(opportunityId), before);
  };
  const open = async () => {
    const opportunityId = randomUUID();
    const organizerPartyId = randomUUID();
    const first = publishedEvent(opportunityId, organizerPartyId);
    await onOpportunityPublished(first);
    await activate(opportunityId); // TD-014: offers are admitted only after activation
    assert.equal(((await submitOffer(actor(), offerBody(opportunityId, "1300", "60"), at(MID))).body as { status?: string }).status, "accepted");
    return { opportunityId, organizerPartyId, first };
  };

  // With an offer in place: the offer, the lock version and the one end job stay as they are.
  const running = await open();
  assert.equal(await pendingJobs(running.opportunityId), 1);
  await deliverAgain(running.opportunityId, running.organizerPartyId, running.first);
  assert.equal(await pendingJobs(running.opportunityId), 1);

  // After a cancellation: the competition is not reopened and no end job is scheduled again.
  const cancelled = await open();
  await onOpportunityCancelled(event("opportunity.cancelled", cancelled.opportunityId));
  await deliverAgain(cancelled.opportunityId, cancelled.organizerPartyId, cancelled.first);
  assert.deepEqual([(await readModel(cancelled.opportunityId)).phase, await pendingJobs(cancelled.opportunityId)], ["cancelled", 0]);

  // After the end: the allocation and its fee records stay, and the end does not run a second time.
  const ended = await open();
  await runCompetitionEnd(await lease(END_JOB, ended.opportunityId), "w1", at(END));
  const endJobs = () => query("SELECT status FROM scheduled_job WHERE aggregate_id = $1 AND job_type = $2", [ended.opportunityId, END_JOB]);
  const endJobsBefore = await endJobs();
  await deliverAgain(ended.opportunityId, ended.organizerPartyId, ended.first);
  assert.deepEqual(await endJobs(), endJobsBefore);
  assert.equal((await readModel(ended.opportunityId)).phase, "closed");
});

test("event cut before its commit (TD-004): a handler whose database session ends after its first write stores nothing, and the event delivered again is applied once", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const opportunityId = randomUUID();
  const published = publishedEvent(opportunityId, randomUUID());
  const rows = async () => [
    (await query("SELECT 1 FROM competition_lock WHERE opportunity_id = $1", [opportunityId])).length,
    (await query("SELECT 1 FROM competition_opportunity WHERE opportunity_id = $1", [opportunityId])).length,
    (await query("SELECT 1 FROM scheduled_job WHERE aggregate_id = $1", [opportunityId])).length,
  ];
  // Another session holds the table, so the handler has written its lock row and waits before its second write.
  const blocker = await getPool().connect();
  let cut: Promise<string>;
  try {
    await blocker.query("BEGIN");
    await blocker.query("LOCK TABLE competition_opportunity IN ACCESS EXCLUSIVE MODE");
    cut = onOpportunityPublished(published).then(() => "applied", (err: Error) => `failed: ${String(err.message).slice(0, 80)}`);
    let pid: number | null = null;
    for (let i = 0; i < 100 && pid === null; i++) {
      const waiting = await blocker.query<{ pid: number }>(
        // By the lock it waits for, not by its statement text: a statement that waits while it is
        // still being prepared is not yet shown as the session's query (seen in CI: "COMMIT", idle).
        "SELECT pid FROM pg_locks WHERE NOT granted AND locktype = 'relation' AND relation = 'competition_opportunity'::regclass AND pid <> pg_backend_pid()",
      );
      pid = waiting.rows[0]?.pid ?? null;
      if (pid === null) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (pid === null) {
      // What the handler did instead of waiting, so a failure here names its cause.
      const state = await Promise.race([cut, new Promise<string>((resolve) => setTimeout(() => resolve("still running"), 100))]);
      const sessions = await blocker.query("SELECT state, wait_event_type, wait_event, left(query, 60) AS query FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND datname = current_database()");
      assert.fail(`the handler does not wait inside its transaction: ${state}; sessions: ${JSON.stringify(sessions.rows)}`);
    }
    // The session of the handler ends here, as when its process is killed: its transaction never commits.
    await blocker.query("SELECT pg_terminate_backend($1)", [pid]);
    assert.match(await cut, /^failed: /);
  } finally {
    await blocker.query("ROLLBACK").catch(() => undefined);
    blocker.release();
  }
  assert.deepEqual(await rows(), [0, 0, 0]);
  // The broker delivers the unacknowledged event again: it is applied as a first delivery, and once.
  await onOpportunityPublished(published);
  assert.deepEqual(await rows(), [1, 1, 1]);
  await onOpportunityPublished(published);
  assert.deepEqual(await rows(), [1, 1, 1]);
});

test("event order: an activation that arrives before its publication is refused for redelivery and applied afterwards", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const opportunityId = randomUUID();
  const activation = event("opportunity.activated", opportunityId, { rule_version: "competition-v2", activated_at: new Date(START).toISOString() });
  await assert.rejects(onOpportunityActivated(activation), /not known yet/);
  await publish({ opportunity_id: opportunityId }, false);
  await onOpportunityActivated(activation);
  assert.deepEqual([(await readModel(opportunityId)).phase, (await readModel(opportunityId)).rule_version], ["open", "competition-v2"]);
});

test("admission TD-014: inside its window a competition admits no offer before opportunity.activated, and admits it afterwards", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const { opportunityId } = await publish({}, false);
  const bidder = actor();
  const submit = async () => ((await submitOffer(bidder, offerBody(opportunityId, "1300", "60"), at(MID))).body as { status?: string; code?: string; reason?: string });
  const activatedAt = async () => (await query<{ activated_at: Date | null }>("SELECT activated_at FROM competition_opportunity WHERE opportunity_id = $1", [opportunityId]))[0].activated_at;

  // Published, the clock inside the window, no activation: refused as not begun. Nothing is ranked.
  assert.equal(await activatedAt(), null);
  const refused = await submit();
  assert.deepEqual([refused.code, refused.reason], ["OFFER_REJECTED", "WINDOW_NOT_OPEN"]);
  assert.equal((await query("SELECT 1 FROM offer WHERE opportunity_id = $1 AND status = 'active'", [opportunityId])).length, 0);

  // Activated: the stated time is kept and the same offer is accepted.
  await activate(opportunityId, START);
  assert.equal((await activatedAt())?.getTime(), START);
  assert.equal((await submit()).status, "accepted");
  // A repeated activation, also with another time or rule version, changes nothing.
  const before = await readModel(opportunityId);
  await activate(opportunityId, START + 5000, "competition-v2");
  assert.deepEqual([await readModel(opportunityId), (await activatedAt())?.getTime()], [before, START]);
});

test("admission TD-014: the state shown to a viewer is scheduled inside the window until the activation, then open", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  // This reading uses the service clock, so the window is laid around the real time.
  const now = Date.now();
  const { opportunityId } = await publish({ start_time: new Date(now - 60_000).toISOString(), end_time: new Date(now + HOUR).toISOString() }, false);
  const viewer = actor();
  assert.equal((await getCompetitionState(opportunityId, viewer.partyId, true)).status, "scheduled");
  await activate(opportunityId, now - 60_000);
  assert.equal((await getCompetitionState(opportunityId, viewer.partyId, true)).status, "open");
  // Not activated and past its end: shown as ended, never as open.
  const past = await publish({ start_time: new Date(now - 2 * HOUR).toISOString(), end_time: new Date(now - HOUR).toISOString() }, false);
  assert.equal((await getCompetitionState(past.opportunityId, viewer.partyId, true)).status, "ended");
});

test("admission TD-014: a competition never activated is not closed by its end job; a late activation dated before the end is applied and the end runs; one dated at or after the end changes nothing", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const endJobs = (opportunityId: string) =>
    query<{ status: string }>("SELECT status FROM scheduled_job WHERE aggregate_id = $1 AND job_type = $2 ORDER BY created_at", [opportunityId, END_JOB]);
  const state = async (opportunityId: string) => {
    const row = (await query<{ phase: string; outcome: string | null; activated_at: Date | null }>("SELECT phase, outcome, activated_at FROM competition_opportunity WHERE opportunity_id = $1", [opportunityId]))[0];
    return { phase: row.phase, outcome: row.outcome, activated_at: row.activated_at };
  };

  // 1. Never activated: the end job finishes without an outcome, a closure record or an allocation.
  const waiting = await publish({}, false);
  await runCompetitionEnd(await lease(END_JOB, waiting.opportunityId), "w1", at(END));
  assert.deepEqual(await state(waiting.opportunityId), { phase: "open", outcome: null, activated_at: null });
  assert.deepEqual((await endJobs(waiting.opportunityId)).map((j) => j.status), ["succeeded"]);
  assert.equal((await query("SELECT 1 FROM competition_closure_record WHERE opportunity_id = $1", [waiting.opportunityId])).length, 0);
  assert.equal((await query("SELECT 1 FROM allocation WHERE opportunity_id = $1", [waiting.opportunityId])).length, 0);
  // Its cancellation still ends it.
  await onOpportunityCancelled(event("opportunity.cancelled", waiting.opportunityId));
  assert.equal((await state(waiting.opportunityId)).phase, "cancelled");

  // 2. The activation is dated before the end but arrives after the end job has passed: it is applied,
  //    one end job is scheduled again, and that job closes the competition in the ordinary way.
  const late = await publish({}, false);
  await runCompetitionEnd(await lease(END_JOB, late.opportunityId), "w1", at(END));
  await activate(late.opportunityId, START);
  await activate(late.opportunityId, START); // delivered again: no second job
  assert.equal((await state(late.opportunityId)).activated_at?.getTime(), START);
  assert.deepEqual((await endJobs(late.opportunityId)).map((j) => j.status), ["succeeded", "pending"]);
  // No offer was admitted meanwhile, also not after the end.
  assert.equal(((await submitOffer(actor(), offerBody(late.opportunityId, "1300", "60"), at(END + 1000))).body as { reason?: string }).reason, "WINDOW_CLOSED");
  await runCompetitionEnd(await lease(END_JOB, late.opportunityId), "w1", at(END + HOUR));
  const closed = await state(late.opportunityId);
  assert.deepEqual([closed.phase, closed.outcome], ["closed", "closed_no_winner"]);

  // 3. The activation is dated at the end, or after it: not applied, before or after the end job.
  const tooLate = await publish({}, false);
  await activate(tooLate.opportunityId, END);
  await activate(tooLate.opportunityId, END + 1);
  assert.equal((await state(tooLate.opportunityId)).activated_at, null);
  assert.equal(((await submitOffer(actor(), offerBody(tooLate.opportunityId, "1300", "60"), at(MID))).body as { reason?: string }).reason, "WINDOW_NOT_OPEN");
  await runCompetitionEnd(await lease(END_JOB, tooLate.opportunityId), "w1", at(END));
  await activate(tooLate.opportunityId, END);
  assert.deepEqual(await state(tooLate.opportunityId), { phase: "open", outcome: null, activated_at: null });
  assert.deepEqual((await endJobs(tooLate.opportunityId)).map((j) => j.status), ["succeeded"]);
  // One millisecond before the end is before the end.
  await activate(tooLate.opportunityId, END - 1);
  assert.equal((await state(tooLate.opportunityId)).activated_at?.getTime(), END - 1);
});

test("event order TD-006: opportunity.cancelled before opportunity.published is kept, and the publication creates the competition as cancelled", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const opportunityId = randomUUID();
  const kept = () => query<{ source_event_id: string; applied: boolean }>(
    "SELECT source_event_id, applied_at IS NOT NULL AS applied FROM opportunity_cancellation_ahead WHERE opportunity_id = $1", [opportunityId]);
  // The early event is kept and acknowledged: refused, it would end in the dead-letter queue and leave nothing behind.
  const early = event("opportunity.cancelled", opportunityId);
  await onOpportunityCancelled(early);
  assert.equal(await readModel(opportunityId), undefined);
  assert.deepEqual(await kept(), [{ source_event_id: early.event_id, applied: false }]);
  // Delivered again, or a second cancellation: still one record, of the first.
  await onOpportunityCancelled(early);
  await onOpportunityCancelled(event("opportunity.cancelled", opportunityId));
  assert.deepEqual(await kept(), [{ source_event_id: early.event_id, applied: false }]);
  // An activation ahead of the publication is still refused: nothing is known to activate.
  await assert.rejects(onOpportunityActivated(event("opportunity.activated", opportunityId, { rule_version: "competition-v1", activated_at: new Date(START).toISOString() })), /not known yet/);

  // The publication arrives: the competition never opens, no end job waits, and no offer is taken.
  await publish({ opportunity_id: opportunityId });
  assert.equal((await readModel(opportunityId)).phase, "cancelled");
  assert.equal(await pendingJobs(opportunityId), 0);
  assert.deepEqual(await kept(), [{ source_event_id: early.event_id, applied: true }]);
  assert.equal((await events("competition.cancellation_recipients")).length, 0);
  await activate(opportunityId, START);
  assert.equal((await readModel(opportunityId)).phase, "cancelled");
  assert.notEqual(((await submitOffer(actor(), offerBody(opportunityId, "1300", "60"), at(MID))).body as { status?: string }).status, "accepted");
  // The publication or the cancellation delivered again changes nothing.
  await publish({ opportunity_id: opportunityId });
  await onOpportunityCancelled(early);
  assert.equal((await readModel(opportunityId)).phase, "cancelled");
  assert.equal(await pendingJobs(opportunityId), 0);

  // In the ordinary order nothing is kept.
  const ordinary = await publish();
  await onOpportunityCancelled(event("opportunity.cancelled", ordinary.opportunityId));
  assert.equal((await readModel(ordinary.opportunityId)).phase, "cancelled");
  assert.equal(Number((await query<{ n: string }>("SELECT count(*)::text AS n FROM opportunity_cancellation_ahead"))[0].n), 1);
});

test("event order TD-006: a cancellation waits for a publication of the same opportunity that has not committed, and then finds the competition", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const opportunityId = randomUUID();
  // Another session holds the table, so the publication has taken its lock for this opportunity, has written its
  // uncommitted lock row and waits. Without the lock of the pair the cancellation would see no competition now,
  // keep itself ahead, and the publication would then commit an open competition.
  const blocker = await getPool().connect();
  let publication: Promise<unknown>;
  let cancellation: Promise<unknown>;
  const waitingFor = async (condition: string) => {
    for (let i = 0; i < 100; i++) {
      if ((await blocker.query(`SELECT 1 FROM pg_locks WHERE NOT granted AND pid <> pg_backend_pid() AND ${condition}`)).rows.length > 0) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return false;
  };
  try {
    await blocker.query("BEGIN");
    await blocker.query("LOCK TABLE competition_opportunity IN ACCESS EXCLUSIVE MODE");
    publication = onOpportunityPublished(publishedEvent(opportunityId, randomUUID()));
    assert.equal(await waitingFor("locktype = 'relation' AND relation = 'competition_opportunity'::regclass"), true, "the publication waits for the table");
    cancellation = onOpportunityCancelled(event("opportunity.cancelled", opportunityId));
    assert.equal(await waitingFor("locktype = 'advisory'"), true, "the cancellation waits for the publication");
    // It has kept nothing while it waits.
    assert.equal((await blocker.query("SELECT 1 FROM opportunity_cancellation_ahead")).rows.length, 0);
  } finally {
    await blocker.query("ROLLBACK");
    blocker.release();
    // Also when an assertion above failed: no started handler is left running into the next test.
    await Promise.allSettled([publication!, cancellation!]);
  }
  await publication!;
  await cancellation!;
  assert.equal((await readModel(opportunityId)).phase, "cancelled");
  assert.equal(await pendingJobs(opportunityId), 0);
  // Applied in the ordinary order after the wait: nothing was kept ahead.
  assert.equal(Number((await query<{ n: string }>("SELECT count(*)::text AS n FROM opportunity_cancellation_ahead"))[0].n), 0);
});

test("event order TD-006: a cancellation and a publication applied at the same moment never leave an open competition", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  for (let round = 0; round < 8; round += 1) {
    const opportunityId = randomUUID();
    const cancellation = onOpportunityCancelled(event("opportunity.cancelled", opportunityId));
    const publication = onOpportunityPublished(publishedEvent(opportunityId, randomUUID()));
    await Promise.all(round % 2 ? [publication, cancellation] : [cancellation, publication]);
    assert.equal((await readModel(opportunityId)).phase, "cancelled", `round ${round}`);
    assert.equal(await pendingJobs(opportunityId), 0, `round ${round}`);
  }
});
