import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { confirmAllocation, END_JOB, runCompetitionEnd } from "../../src/competition/closure";
import { onCommitmentSigned, onOpportunityActivated, onOpportunityCancelled } from "../../src/competition/events";
import { submitOffer } from "../../src/competition/offers";
import { query } from "../../src/infra/db";
import type { Envelope } from "../../src/infra/outbox";
import { test } from "../harness";
import { actor, at, DEFAULT_CONFIG, END, events, lease, offerBody, publish, resetDb, setConfig, START } from "./helpers";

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
  const activation = event("opportunity.activated", activatedOpportunity.opportunityId, { rule_version: "rules-2" });
  await onOpportunityActivated(activation);
  const afterActivation = await readModel(activatedOpportunity.opportunityId);
  assert.deepEqual([afterActivation.phase, afterActivation.rule_version], ["open", "rules-2"]);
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
  await onOpportunityActivated(event("opportunity.activated", cancelledOpportunity.opportunityId, { rule_version: "rules-9" }));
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

test("event order: an activation that arrives before its publication is refused for redelivery and applied afterwards", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const opportunityId = randomUUID();
  const activation = event("opportunity.activated", opportunityId, { rule_version: "rules-2" });
  await assert.rejects(onOpportunityActivated(activation), /not known yet/);
  await publish({ opportunity_id: opportunityId });
  await onOpportunityActivated(activation);
  assert.deepEqual([(await readModel(opportunityId)).phase, (await readModel(opportunityId)).rule_version], ["open", "rules-2"]);
});

test("event order: opportunity.cancelled before opportunity.published", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const opportunityId = randomUUID();
  // Either the early event is refused, so that the broker delivers it again after the publication,
  // or it is kept. Acknowledging it and then opening the competition is the one outcome that is wrong.
  const early = event("opportunity.cancelled", opportunityId);
  const first = await onOpportunityCancelled(early).then(() => "acknowledged", () => "refused for redelivery");
  await publish({ opportunity_id: opportunityId });
  if (first === "acknowledged") {
    assert.equal((await readModel(opportunityId)).phase, "cancelled", "the cancellation was acknowledged before the publication and then lost");
  } else {
    await onOpportunityCancelled(early);
    assert.equal((await readModel(opportunityId)).phase, "cancelled");
    assert.equal(await pendingJobs(opportunityId), 0);
  }
});
