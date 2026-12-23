import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { onParticipantComplianceChanged } from "../../src/competition/events";
import { configureAutoBid, runAutoBidCheck } from "../../src/competition/autobid";
import { AUTOBID_JOB, submitOffer } from "../../src/competition/offers";
import { adminCompetitionDetail, adminListCompetitions, getCompetitionState, getMyOffer, listMyOffers } from "../../src/competition/queries";
import { query } from "../../src/infra/db";
import type { Envelope } from "../../src/infra/outbox";
import { test } from "../harness";
import { actor, at, count, END, events, lease, offerBody, publish, resetDb, setEligible, START } from "./helpers";

const MID = START + (END - START) / 2;
const body = (r: { body: unknown }) => r.body as Record<string, any>;
const compliance = (opportunityId: string, partyId: string, complete: boolean, atMs: number): Envelope => ({
  event_id: randomUUID(), event_type: "opportunity.participant_compliance_changed", timestamp: new Date(atMs).toISOString(),
  aggregate_id: opportunityId, actor_id: "system", anonymous_alias: null, correlation_id: null, schema_version: 1,
  payload: { opportunity_id: opportunityId, party_id: partyId, complete },
});

test("compliance gate: an offer needs complete participant compliance when the opportunity asks for it (D-148)", async () => {
  await resetDb();
  const gated = await publish({ participant_compliance_required: true });
  const open = await publish();
  const [a, b] = [actor(), actor()];
  const submit = (who = a, price = "1100", id = gated.opportunityId, ms = MID) => submitOffer(who, offerBody(id, price, "20"), at(ms)).then(body);

  // Fail closed: with no recorded answer the offer is refused, and refused offers are inert.
  assert.equal((await submit()).reason, "COMPLIANCE_INCOMPLETE");
  assert.deepEqual([await count("offer_version"), await count("offer"), await count("ranking_entry"), await count("offer_submission_rejection")], [0, 0, 0, 1]);
  const before = await getCompetitionState(gated.opportunityId, a.partyId, true);
  assert.deepEqual([before.complianceRequired, before.viewerComplianceComplete, before.viewerCanParticipate], [true, false, true]);

  await onParticipantComplianceChanged(compliance(gated.opportunityId, a.partyId, true, 2000));
  assert.equal((await submit()).status, "accepted");
  assert.equal((await getCompetitionState(gated.opportunityId, a.partyId, true)).viewerComplianceComplete, true);
  // Another participant's compliance is its own.
  assert.equal((await submit(b)).reason, "COMPLIANCE_INCOMPLETE");

  // An older or repeated event never overwrites a newer answer.
  await onParticipantComplianceChanged(compliance(gated.opportunityId, a.partyId, false, 1000));
  assert.equal((await submit(a, "1150", gated.opportunityId, MID + 1)).status, "accepted");
  // A newer "incomplete" blocks further revisions and leaves the effective offer as it was.
  await onParticipantComplianceChanged(compliance(gated.opportunityId, a.partyId, false, 3000));
  const head = async () => JSON.stringify(await query("SELECT current_offer_version_id, status FROM offer"));
  const kept = await head();
  assert.equal((await submit(a, "1200", gated.opportunityId, MID + 2)).reason, "COMPLIANCE_INCOMPLETE");
  assert.equal(await head(), kept);
  const mine = await getMyOffer(a.partyId, gated.opportunityId) as Record<string, any>;
  assert.deepEqual([mine.versions.length, mine.rejections.map((r: any) => r.reasonCode ?? r.reason)], [2, ["COMPLIANCE_INCOMPLETE", "COMPLIANCE_INCOMPLETE"]]);

  // An opportunity that asks for nothing, or was published before D-148, is not gated.
  assert.equal((await submit(b, "1100", open.opportunityId)).status, "accepted");
  const state = await getCompetitionState(open.opportunityId, b.partyId, true);
  assert.deepEqual([state.complianceRequired, state.viewerComplianceComplete], [false, true]);
});

test("missing display labels: a competition published without them works everywhere it is listed", async () => {
  await resetDb();
  const { opportunityId, organizerPartyId } = await publish();
  const a = actor();
  assert.equal(body(await submitOffer(a, offerBody(opportunityId, "1100", "20"), at(MID))).status, "accepted");

  const state = await getCompetitionState(opportunityId, a.partyId, true) as Record<string, any>;
  assert.deepEqual([state.title, state.priceUnit, state.quantityUnit, state.transactionCurrency], [null, null, null, "IRR"]);
  const mine = (await listMyOffers(a.partyId, { limit: undefined, cursor: undefined })).items as Array<Record<string, any>>;
  assert.equal(mine.length, 1);
  assert.deepEqual([mine[0].title, mine[0].priceUnit, mine[0].quantityUnit], [null, null, null]);
  const admin = (await adminListCompetitions({ limit: undefined, cursor: undefined })).items as Array<Record<string, any>>;
  assert.deepEqual([admin.length, admin[0].title, admin[0].quantityUnit], [1, null, null]);
  assert.equal(((await adminCompetitionDetail(opportunityId)) as Record<string, any>).opportunityId, opportunityId);
  // The organizer's view is unaffected too.
  assert.equal((await getCompetitionState(opportunityId, organizerPartyId, true)).viewerIsOrganizer, true);
});

test("automatic bidding obeys the manual offer's requirements: held while unmet, resumed without catching up (D-152)", async () => {
  await resetDb();
  const { opportunityId } = await publish({ participant_compliance_required: true });
  const [me, rival] = [actor(), actor()];
  for (const who of [me, rival]) await onParticipantComplianceChanged(compliance(opportunityId, who.partyId, true, 1000));
  await submitOffer(me, offerBody(opportunityId, "1100", "40"), at(MID));
  await submitOffer(rival, offerBody(opportunityId, "1300", "40"), at(MID + 1));
  await configureAutoBid(me, { opportunityId, limitPrice: "2000", intervalSeconds: 10 }, at(MID + 1000));
  const check = async (ms: number) => runAutoBidCheck(await lease(AUTOBID_JOB, opportunityId), "w1", at(ms));
  const mine = async () => (await getMyOffer(me.partyId, opportunityId)) as Record<string, any>;
  const snapshot = async () => JSON.stringify(await query("SELECT offer_id, current_offer_version_id, status FROM offer ORDER BY offer_id"));

  // A mandatory requirement becomes incomplete during the competition.
  await onParticipantComplianceChanged(compliance(opportunityId, me.partyId, false, 2000));
  const before = await snapshot();
  await check(MID + 11_000);
  let state = await mine();
  assert.deepEqual([state.automaticBidding.status, state.automaticBidding.holdReason, state.versions.length], ["active", "compliance_incomplete", 1]);
  assert.equal(state.automaticBidding.nextCheckAt, new Date(MID + 21_000).toISOString()); // the schedule is kept
  assert.deepEqual([await snapshot(), state.offer.status], [before, "active"]); // the valid offer stays in the competition
  assert.equal((await events("offer.autobid_suspended")).length, 1);
  // The manual path is refused for the same reason.
  assert.equal(body(await submitOffer(me, offerBody(opportunityId, "1350", "40"), at(MID + 12_000))).reason, "COMPLIANCE_INCOMPLETE");
  // A second held check tells the participant nothing new and still submits nothing.
  await check(MID + 21_000);
  assert.deepEqual([(await events("offer.autobid_suspended")).length, await count("offer_version")], [1, 2]);

  // Complete again: the next scheduled check submits once. The two held checks are not made up for.
  await onParticipantComplianceChanged(compliance(opportunityId, me.partyId, true, 3000));
  await check(MID + 31_000);
  state = await mine();
  assert.deepEqual([state.automaticBidding.holdReason, state.versions.length, state.versions[0].automatic, state.offer.rank], [null, 2, true, 1]);
  assert.equal((await events("offer.autobid_resumed")).length, 1);

  // Eligibility is asked again before every automatic submission; no answer is not a yes.
  await submitOffer(rival, offerBody(opportunityId, "1500", "40"), at(MID + 32_000));
  setEligible(me, false);
  await check(MID + 41_000);
  assert.deepEqual([(await mine()).automaticBidding.holdReason, await count("offer_version")], ["participation_not_allowed", 4]);
  setEligible(me, null);
  await check(MID + 51_000);
  assert.deepEqual([(await mine()).automaticBidding.holdReason, await count("offer_version")], ["eligibility_unverified", 4]);
  setEligible(me, true);
  await check(MID + 61_000);
  assert.deepEqual([(await mine()).automaticBidding.holdReason, await count("offer_version"), (await mine()).offer.rank], [null, 5, 1]);
});

test("concurrent automatic checks: one worker acts; a compliance change racing a check never yields a second submission (D-152)", async () => {
  await resetDb();
  const { opportunityId } = await publish({ participant_compliance_required: true });
  const [me, rival] = [actor(), actor()];
  for (const who of [me, rival]) await onParticipantComplianceChanged(compliance(opportunityId, who.partyId, true, 1000));
  await submitOffer(me, offerBody(opportunityId, "1100", "40"), at(MID));
  await submitOffer(rival, offerBody(opportunityId, "1300", "40"), at(MID + 1));
  await configureAutoBid(me, { opportunityId, limitPrice: "2000", intervalSeconds: 10 }, at(MID + 1000));
  const job = await lease(AUTOBID_JOB, opportunityId);
  const results = await Promise.all([
    runAutoBidCheck(job, "w1", at(MID + 11_000)).then(() => "ok", (e: Error) => e.message),
    runAutoBidCheck(job, "w2", at(MID + 11_000)).then(() => "ok", (e: Error) => e.message),
    onParticipantComplianceChanged(compliance(opportunityId, me.partyId, false, 2000)).then(() => "event"),
  ]);
  assert.equal(results.filter((r) => r === "ok").length, 1, results.join(" | "));
  // Whichever order the database chose, at most one automatic version exists and one check is pending.
  const automatic = await count("offer_version WHERE is_automatic");
  assert.ok(automatic <= 1, `automatic versions: ${automatic}`);
  assert.equal(await count("scheduled_job WHERE job_type = $1 AND status = 'pending'", [AUTOBID_JOB]), 1);
  // From here the change is in force: the next check is held.
  await runAutoBidCheck(await lease(AUTOBID_JOB, opportunityId), "w1", at(MID + 21_000));
  const mine = (await getMyOffer(me.partyId, opportunityId)) as Record<string, any>;
  assert.deepEqual([mine.automaticBidding.holdReason, await count("offer_version WHERE is_automatic")], ["compliance_incomplete", automatic]);
});
