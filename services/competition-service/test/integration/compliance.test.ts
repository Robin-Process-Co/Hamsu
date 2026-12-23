import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import { onParticipantComplianceChanged } from "../../src/competition/events";
import { submitOffer } from "../../src/competition/offers";
import { adminCompetitionDetail, adminListCompetitions, getCompetitionState, getMyOffer, listMyOffers } from "../../src/competition/queries";
import { query } from "../../src/infra/db";
import type { Envelope } from "../../src/infra/outbox";
import { test } from "../harness";
import { actor, at, count, END, offerBody, publish, resetDb, START } from "./helpers";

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
