import { Frac } from "./decimal";
import { evaluate, type ScoringOffer, type ScoringParams } from "./scoring";
import type { CompetitionParams } from "./validation";

export type AutoBidDecision =
  | { action: "none"; reason: "ranked_first" }
  | { action: "submit"; price: Frac }
  | { action: "stop"; reason: "no_first_rank_price" };

/**
 * One scheduled automatic-bidding check (competition-rules.md §6.2–§6.6).
 *
 * `offers` is the current effective valid set, read after any earlier queued check has
 * completed (§6.7). `mine` must be in it. Only the price changes; quantity and every other
 * field stay as they are.
 *
 * A candidate is tested with the real scoring and tie-break rules. A new version always
 * gets a later submission time and a larger registration number than every existing
 * version, so the candidate loses every exact-score tie.
 */
export function decideAutoBid(
  params: CompetitionParams,
  scoring: ScoringParams,
  offers: ScoringOffer[],
  mineId: string,
  limitPrice: Frac,
): AutoBidDecision {
  const mine = offers.find((offer) => offer.offerId === mineId);
  if (!mine) throw new Error("automatic bidding needs an effective offer");

  if (evaluate(scoring, offers).ranked[0].offerId === mineId) {
    return { action: "none", reason: "ranked_first" };
  }

  const steps = maxCandidateSteps(params, mine.price, limitPrice);
  if (steps < 1n) return { action: "stop", reason: "no_first_rank_price" };

  const later = offers.reduce((max, o) => (o.submissionMs > max ? o.submissionMs : max), 0n) + 1n;
  const largerRegistration =
    offers.reduce((max, o) => (o.registrationNumber > max ? o.registrationNumber : max), 0n) + 1n;

  const priceAt = (n: bigint): Frac => {
    const delta = params.priceStep.mul(Frac.of(n));
    return params.mode === "auction" ? mine.price.add(delta) : mine.price.sub(delta);
  };
  const wouldRankFirst = (n: bigint): boolean => {
    const candidate: ScoringOffer = {
      ...mine,
      price: priceAt(n),
      submissionMs: later,
      registrationNumber: largerRegistration,
    };
    const set = offers.map((offer) => (offer.offerId === mineId ? candidate : offer));
    return evaluate(scoring, set).ranked[0].offerId === mineId;
  };

  // Moving the price further in the competition direction never lowers this offer's
  // standing: its own price score cannot fall and no other offer's score can rise.
  // So the first-rank condition is monotonic along the progression and the smallest
  // qualifying step can be found by bisection, then confirmed directly.
  if (!wouldRankFirst(steps)) return { action: "stop", reason: "no_first_rank_price" };
  let low = 1n;
  let high = steps;
  while (low < high) {
    const mid = (low + high) / 2n;
    if (wouldRankFirst(mid)) high = mid;
    else low = mid + 1n;
  }
  return { action: "submit", price: priceAt(low) };
}

/**
 * Number of grid steps available from the current price within the participant's limit
 * (§6.5) and, for an auction, the maximum upward step (§5.5). A tender has no maximum
 * decrement; its price must stay above zero.
 */
function maxCandidateSteps(params: CompetitionParams, current: Frac, limit: Frac): bigint {
  let room: Frac;
  if (params.mode === "auction") {
    room = limit.sub(current);
    if (params.maxPriceStep && params.maxPriceStep.lt(room)) room = params.maxPriceStep;
  } else {
    room = current.sub(limit);
    const aboveZero = current.sub(params.priceStep);
    if (!aboveZero.isPositive()) return 0n;
  }
  if (!room.isPositive()) return 0n;
  const ratio = room.div(params.priceStep);
  let steps = ratio.n / ratio.d;
  if (params.mode === "tender") {
    // Keep the resulting price strictly positive.
    const maxPositive = current.div(params.priceStep);
    let cap = maxPositive.n / maxPositive.d;
    if (maxPositive.isInteger()) cap -= 1n;
    if (cap < steps) steps = cap;
  }
  return steps;
}
