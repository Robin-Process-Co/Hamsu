import assert from "node:assert/strict";
import { exitOffer, submitOffer, withdrawOffer } from "../../src/competition/offers";
import { loadCompetition, lockCompetition } from "../../src/competition/store";
import { query, withTransaction } from "../../src/infra/db";
import { test } from "../harness";
import { actor, at, DEFAULT_CONFIG, events, offerBody, publish, resetDb, setConfig, START } from "./helpers";

test("offer exit events name the participant they concern, for the notice to that participant only", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const { opportunityId } = await publish({ withdrawal_deadline: new Date(START + 30 * 60_000).toISOString() });
  const [leaves, removed] = [actor(), actor()];
  await submitOffer(leaves, offerBody(opportunityId, "1300", "40"), at(START + 60_000));
  await submitOffer(removed, offerBody(opportunityId, "1200", "40"), at(START + 60_001));

  await withdrawOffer(leaves, opportunityId, at(START + 120_000));
  const offerId = (await query<{ offer_id: string }>("SELECT offer_id FROM offer WHERE participant_party_id = $1", [removed.partyId]))[0].offer_id;
  await withTransaction(async (db) => {
    await lockCompetition(db, opportunityId);
    const competition = (await loadCompetition(db, opportunityId))!;
    await exitOffer(db, competition, offerId, removed.partyId, "invalidated", "test", "admin:op", await at(START + 180_000)(db), null);
  });
  assert.deepEqual((await events("offer.withdrawn", opportunityId)).map((e) => e.participant_party_id), [leaves.partyId]);
  assert.deepEqual((await events("offer.invalidated", opportunityId)).map((e) => [e.participant_party_id, e.offer_id]), [[removed.partyId, offerId]]);
});
