import assert from "node:assert/strict";
import { invalidateOffer } from "../../src/competition/offer-invalidation";
import { submitOffer } from "../../src/competition/offers";
import { query } from "../../src/infra/db";
import type { DomainError } from "../../src/infra/errors";
import { test } from "../harness";
import { actor, at, count, DEFAULT_CONFIG, events, offerBody, publish, resetDb, setConfig, START } from "./helpers";

const code = (work: Promise<unknown>) => work.then(() => "ok", (e: DomainError) => e.code ?? String((e as Error).message));
const BODY = { reason: "not acceptable", calculationImpact: "ranking changes" };

// The route itself is closed for every operator (its permission key is open, D-192 item 2); this is the command behind it.
test("offer invalidation D-362: where only test accounts may act, an offer is invalidated only when its party and the organizer are listed test accounts now", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const { opportunityId, organizerPartyId } = await publish();
  const bidder = actor();
  await submitOffer(bidder, offerBody(opportunityId, "1300", "40"), at(START + 60_000));
  const offerId = (await query<{ offer_id: string }>("SELECT offer_id FROM offer WHERE participant_party_id = $1", [bidder.partyId]))[0].offer_id;
  const invalidate = () => code(invalidateOffer("operator-1", opportunityId, offerId, BODY, null, at(START + 120_000)));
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
  try {
    // Stage, an environment without a name and one with an unknown name: the same rule.
    for (const name of ["stage", undefined, "other"]) {
      if (name === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = name;
      // Nobody listed, only the participant, only the organizer: one party that is not a test account is enough.
      for (const known of [[], [bidder.partyId], [organizerPartyId]]) {
        listed = new Set(known);
        assert.equal(await invalidate(), "SYNTHETIC_ACCOUNT_REQUIRED", `${name} ${known.length}`);
      }
      listed = "down";
      assert.equal(await invalidate(), "SYNTHETIC_STANDING_UNAVAILABLE", String(name));
    }
    assert.deepEqual([await count("offer WHERE status = 'active'"), (await events("offer.invalidated", opportunityId)).length], [1, 0]);
    assert.deepEqual([...new Set(asked)].sort(), [bidder.partyId, organizerPartyId].sort());
    // An offer that does not exist names no party: nothing is asked, and the answer is the ordinary one.
    asked.length = 0;
    assert.equal(await code(invalidateOffer("operator-1", opportunityId, opportunityId, BODY, null, at(START + 120_000))), "NOT_FOUND");
    assert.equal(asked.length, 0);

    process.env.HAMSU_APP_ENV = "stage";
    listed = new Set([bidder.partyId, organizerPartyId]);
    assert.equal(await invalidate(), "ok");
    assert.deepEqual((await events("offer.invalidated", opportunityId)).map((e) => [e.participant_party_id, e.offer_id]), [[bidder.partyId, offerId]]);
    assert.equal(await invalidate(), "OFFER_NOT_ACTIVE");
  } finally {
    setPartyTestStandingPort(null);
    if (environment === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = environment;
  }
});

test("offer invalidation: where the environment's own gates decide, nothing is asked", async () => {
  await resetDb();
  await setConfig(DEFAULT_CONFIG);
  const { opportunityId } = await publish();
  const bidder = actor();
  await submitOffer(bidder, offerBody(opportunityId, "1300", "40"), at(START + 60_000));
  const offerId = (await query<{ offer_id: string }>("SELECT offer_id FROM offer WHERE participant_party_id = $1", [bidder.partyId]))[0].offer_id;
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
  try {
    listed = "down";
    for (const name of ["development", "production"]) {
      process.env.HAMSU_APP_ENV = name;
      assert.equal(await code(invalidateOffer("operator-1", opportunityId, offerId, BODY, null, at(START + 120_000))), name === "development" ? "ok" : "OFFER_NOT_ACTIVE");
    }
    assert.equal(asked.length, 0);
  } finally {
    setPartyTestStandingPort(null);
    if (environment === undefined) delete process.env.HAMSU_APP_ENV; else process.env.HAMSU_APP_ENV = environment;
  }
});
