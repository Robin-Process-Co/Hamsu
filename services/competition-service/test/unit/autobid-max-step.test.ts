import assert from "node:assert/strict";
import { decideAutoBid } from "../../src/domain/autobid";
import { parseDecimal } from "../../src/domain/decimal";
import type { ScoringOffer, ScoringParams } from "../../src/domain/scoring";
import { validateOffer, type CompetitionParams } from "../../src/domain/validation";
import { test } from "../harness";

const d = (text: string) => parseDecimal(text)!;
const offer = (id: string, price: string, reg: bigint): ScoringOffer => ({
  offerId: id, price: d(price), quantity: d("100"), submissionMs: reg, registrationNumber: reg,
});
// The figures of competition-rules.md §6.4: step 5,000, maximum upward step 30,000. Equal quantities,
// so the price alone decides the rank.
const params: CompetitionParams = {
  mode: "auction", divisible: true, basePrice: d("50000"), priceStep: d("5000"), maxPriceStep: d("30000"),
  qcap: d("100"), qmin: d("10"), quantityStep: d("5"),
};
const scoring: ScoringParams = { mode: "auction", qcap: d("100"), priceWeight: d("70"), quantityWeight: d("30") };
const decide = (first: string, limit: string) => {
  const decision = decideAutoBid(params, scoring, [offer("me", "100000", 1n), offer("first", first, 2n)], "me", d(limit));
  return decision.action === "submit" ? decision.price.toDecimal() : `${decision.action}: ${decision.reason}`;
};

test("automatic bidding with a maximum step (§6.4): the confirmed example submits 125,000, not 105,000", () => {
  assert.equal(decide("120000", "150000"), "125000");
});

test("automatic bidding with a maximum step (§5.5, §6.5, §6.6): the winning price exactly one maximum step away is submitted; one beyond it stops the instruction", () => {
  // 130,000 is 30,000 above the own price: the largest revision the opportunity allows.
  assert.equal(decide("125000", "150000"), "130000");
  // 135,000 would need 35,000. No smaller price ranks first, and nothing is submitted as a fallback.
  assert.equal(decide("130000", "150000"), "stop: no_first_rank_price");
  // The ceiling still limits first: within the step, beyond the ceiling.
  assert.equal(decide("120000", "120000"), "stop: no_first_rank_price");
  assert.equal(decide("120000", "125000"), "125000");
  // What the check submits is a revision the manual rule accepts, and one grid point more is not.
  const terms = (price: string) => ({ price: d(price), quantity: d("100"), allOrNothing: false, minAcceptableQuantity: null });
  assert.equal(validateOffer(params, terms("100000"), terms("130000")).ok, true);
  assert.equal(validateOffer(params, terms("100000"), terms("135000")).ok, false);
});
