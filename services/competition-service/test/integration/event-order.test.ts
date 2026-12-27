import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { confirmAllocation, END_JOB, runCompetitionEnd } from "../../src/competition/closure";
import { onCommitmentSigned, onOpportunityActivated, onOpportunityCancelled, onOpportunityPublished } from "../../src/competition/events";
import { submitOffer } from "../../src/competition/offers";
import { getPool, query } from "../../src/infra/db";
import type { Envelope } from "../../src/infra/outbox";
import { test } from "../harness";
import { actor, at, DEFAULT_CONFIG, END, events, lease, offerBody, publish, publishedEvent, resetDb, setConfig, START } from "./helpers";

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
  const activatedOpportunity = await publish();
  const activation = event("opportunity.activated", activatedOpportunity.opportunityId, { rule_version: "competition-v2" });
  await onOpportunityActivated(activation);
  const afterActivation = await readModel(activatedOpportunity.opportunityId);
  assert.deepEqual([afterActivation.phase, afterActivation.rule_version], ["open", "competition-v2"]);
  await onOpportunityActivated(activation);
  assert.deepEqual(await readModel(activatedOpportunity.opportunityId), afterActivation);

  // opportunity.cancelled, with an offer and an end job in place
  const cancelledOpportunity = await publish();
  const bidder = actor();
  assert.equal(((await submitOffer(bidder, offerBody(cancelledOpportunity.opportunityId, "1300", "60"), at(MID))).body as { status?: string }).status, "accepted");
  const cancellation = event("opportunity.cancelled", cancelledOpportunity.opportunityId);
  await onOpportunityCancelled(cancellation);
  const afterCancellation = await readModel(cancelledOpportunity.opportunityId);
  assert.equal(afterCancellation.phase, "cancelled");
  assert.equal(await pendingJobs(cancelledOpportunity.opportunityId), 0);
  const closedAt = await query("SELECT closed_at, updated_at FROM competition_opportunity WHERE opportunity_id = $1", [cancelledOpportunity.opportunityId]);
  await onOpportunityCancelled(cancellation);
  assert.deepEqual(await readModel(cancelledOpportunity.opportunityId), afterCancellation);
  assert.deepEqual(await query("SELECT closed_at, updated_at FROM competition_opportunity WHERE opportunity_id = $1", [cancelledOpportunity.opportunityId]), closedAt);
  // A late activation does not reopen a cancelled competition.
  await onOpportunityActivated(event("opportunity.activated", cancelledOpportunity.opportunityId, { rule_version: "competition-v2" }));
  assert.deepEqual(await readModel(cancelledOpportunity.opportunityId), afterCancellation);

  // commitment.signed
  const signedOpportunity = await publish();
  const winner = actor();
  assert.equal(((await submitOffer(winner, offerBody(signedOpportunity.opportunityId, "1300", "100"), at(MID))).body as { status?: string }).status, "accepted");
  await runCompetitionEnd(await lease(END_JOB, signedOpportunity.opportunityId), "w1", at(END));
  const [allocation] = await query<{ allocation_id: string }>("SELECT allocation_id FROM allocation WHERE opportunity_id = $1", [signedOpportunity.opportunityId]);
  await confirmAllocation(winner, signedOpportunity.opportunityId, allocation.allocation_id, at(END + HOUR));
  const allocationState = () =>
    query("SELECT status, finalized_at FROM allocation WHERE allocation_id = $1", [allocation.allocation_id]);
  // Not every required signature yet: nothing is finalized.
  await onCommitmentSigned(event("commitment.signed", signedOpportunity.opportunityId, { allocation_id: allocation.allocation_id, all_required_signatures_complete: false }));
  assert.equal((await allocationState())[0].status, "provisional");
  const signed = event("commitment.signed", signedOpportunity.opportunityId, { allocation_id: allocation.allocation_id, all_required_signatures_complete: true });
  await onCommitmentSigned(signed);
  const finalized = await allocationState();
  assert.equal(finalized[0].status, "finalized");
  const afterSigning = await readModel(signedOpportunity.opportunityId);
  await onCommitmentSigned(signed);
  assert.deepEqual(await allocationState(), finalized);
  assert.deepEqual(await readModel(signedOpportunity.opportunityId), afterSigning);
  assert.equal((await events("allocation.finalized", signedOpportunity.opportunityId)).length, 1);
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

  // After the end: the allocation and its invoices stay, and the end does not run a second time.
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
        "SELECT pid FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND pid <> pg_backend_pid() AND query ILIKE '%INSERT INTO competition_opportunity%'",
      );
      pid = waiting.rows[0]?.pid ?? null;
      if (pid === null) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.ok(pid !== null, "the handler waits inside its transaction");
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
  const activation = event("opportunity.activated", opportunityId, { rule_version: "competition-v2" });
  await assert.rejects(onOpportunityActivated(activation), /not known yet/);
  await publish({ opportunity_id: opportunityId });
  await onOpportunityActivated(activation);
  assert.deepEqual([(await readModel(opportunityId)).phase, (await readModel(opportunityId)).rule_version], ["open", "competition-v2"]);
});

test("event order: opportunity.cancelled before opportunity.published", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const opportunityId = randomUUID();
  // The early event is refused, so that the broker delivers it again. Acknowledging it would lose it,
  // and the publication would then open the competition.
  const early = event("opportunity.cancelled", opportunityId);
  await assert.rejects(onOpportunityCancelled(early), /not known yet/);
  assert.equal(await readModel(opportunityId), undefined);
  await publish({ opportunity_id: opportunityId });
  assert.equal((await readModel(opportunityId)).phase, "open");
  await onOpportunityCancelled(early);
  assert.equal((await readModel(opportunityId)).phase, "cancelled");
  assert.equal(await pendingJobs(opportunityId), 0);
});
