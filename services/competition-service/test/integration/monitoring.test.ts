import assert from "node:assert/strict";
import { onOpportunityCancelled } from "../../src/competition/events";
import { submitOffer } from "../../src/competition/offers";
import { monitorCompetition, monitorCompetitions } from "../../src/competition/queries";
import { query } from "../../src/infra/db";
import { test } from "../harness";
import { actor, at, offerBody, publish, resetDb, START } from "./helpers";

test("monitoring: active competitions only, and nothing of a participant or the organizer (D-192)", async () => {
  await resetDb();
  const { opportunityId, organizerPartyId } = await publish();
  const other = await publish();
  const bidders = [actor(), actor()];
  for (const [i, bidder] of bidders.entries()) {
    const answer = await submitOffer(bidder, offerBody(opportunityId, `1${i + 1}50`, "20"), at(START + 60_000 * (i + 1)));
    assert.equal((answer.body as { status?: string }).status, "accepted");
  }
  const list = await monitorCompetitions({ limit: undefined, cursor: undefined });
  const detail = await monitorCompetition(opportunityId);
  // Written out on purpose: a new field of this answer has to be decided here.
  assert.deepEqual(Object.keys(list.items[0]).sort(), ["activeOfferCount", "endTime", "mode", "opportunityId", "paused", "quantityCap", "quantityUnit", "startTime", "status", "title", "transactionCurrency"]);
  assert.deepEqual(Object.keys(detail).sort(), ["acceptsOffers", "activeOfferCount", "basePrice", "endTime", "mode", "opportunityId", "paused", "priceUnit", "quantityCap", "quantityUnit", "serverTime", "startTime", "status", "title", "transactionCurrency"]);
  assert.equal(list.items.find((i) => i.opportunityId === opportunityId)?.activeOfferCount, 2);
  assert.equal(detail.activeOfferCount, 2);
  assert.equal(detail.acceptsOffers, detail.status === "open");
  assert.deepEqual([list.items[0].paused, detail.paused], [false, false]);

  // By value too: whatever is stored about the two offers appears nowhere in the answers.
  const stored = await query<{ offer_id: string; participant_party_id: string; unit_price: string; anonymous_alias: string }>(
    `SELECT o.offer_id, o.participant_party_id, v.unit_price::text, a.anonymous_alias
       FROM offer o JOIN offer_version v ON v.offer_version_id = o.current_offer_version_id
       JOIN opportunity_participant_alias a ON a.opportunity_id = o.opportunity_id AND a.participant_party_id = o.participant_party_id
      WHERE o.opportunity_id = $1`, [opportunityId]);
  assert.equal(stored.length, 2);
  const text = JSON.stringify([list, detail]);
  for (const value of [organizerPartyId, other.organizerPartyId, ...bidders.flatMap((b) => [b.partyId, b.accountId]),
    ...stored.flatMap((r) => [r.offer_id, r.participant_party_id, `"${Number(r.unit_price)}"`, `"${r.anonymous_alias}"`])]) {
    assert.equal(text.includes(value), false, value);
  }

  // Pages, without repeating or losing one.
  const first = await monitorCompetitions({ limit: 1, cursor: undefined });
  const second = await monitorCompetitions({ limit: 1, cursor: first.nextCursor });
  assert.deepEqual([first.items[0].opportunityId, second.items[0].opportunityId].sort(), [opportunityId, other.opportunityId].sort());
  assert.equal(second.nextCursor, null);

  // A competition that ended for good is no longer an active one.
  await onOpportunityCancelled({
    event_id: "00000000-0000-4000-8000-0000000000c1", event_type: "opportunity.cancelled", timestamp: new Date().toISOString(), aggregate_id: opportunityId,
    actor_id: "system", anonymous_alias: null, correlation_id: null, schema_version: 1, payload: { opportunity_id: opportunityId },
  });
  assert.deepEqual((await monitorCompetitions({ limit: undefined, cursor: undefined })).items.map((i) => i.opportunityId), [other.opportunityId]);
  await assert.rejects(monitorCompetition(opportunityId), (e: { code?: string }) => e.code === "NOT_FOUND");
});
