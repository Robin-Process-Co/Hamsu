import { Frac } from "./decimal";

/** A ranked effective valid offer entering allocation. */
export type RankedOffer = {
  offerId: string;
  rank: number;
  quantity: Frac;
  price: Frac;
  allOrNothing: boolean;
  minAcceptableQuantity: Frac | null;
};

/** Locked allocation conditions (competition-rules.md §3.3, §12). */
export type AllocationConditions = {
  divisible: boolean;
  qcap: Frac;
  minAllocationQuantity: Frac | null;
  minTotalAllocation: Frac | null;
  maxWinnerCount: number | null;
  fullCompletionRequired: boolean;
  /**
   * Decision D-245: an offer is allocated its exact offered quantity or passed over; no part of an
   * offer is ever allocated. Set from the competition's bound rule version. When it is not set, the
   * earlier rules apply (partial allocation within the participant's own acceptance condition).
   */
  fullOfferOnly?: boolean;
};

export type Grant = { offerId: string; rank: number; quantity: Frac; price: Frac };

export type AllocationOutcome =
  | { result: "allocated"; grants: Grant[]; total: Frac; remainder: Frac }
  | {
      result: "no_winner";
      reason: "no_valid_offer" | "minimum_total_not_met" | "full_completion_not_met";
      total: Frac;
    };

/**
 * Quantity an offer may take from `available`, or null when its own acceptance condition
 * or the organizer minimum for one allocation cannot be met (§12.2, §12.3).
 */
export function grantFor(
  offer: RankedOffer,
  available: Frac,
  conditions: AllocationConditions,
): Frac | null {
  if (!available.isPositive()) return null;
  // D-245: what is left either covers the whole offer or the offer is passed over. Never rounded, never cut.
  if (conditions.fullOfferOnly && available.lt(offer.quantity)) return null;
  const quantity = offer.quantity.min(available);
  if (!conditions.divisible && !quantity.eq(conditions.qcap)) return null;
  if (offer.allOrNothing && !quantity.eq(offer.quantity)) return null;
  if (offer.minAcceptableQuantity && quantity.lt(offer.minAcceptableQuantity)) return null;
  if (conditions.minAllocationQuantity && quantity.lt(conditions.minAllocationQuantity)) return null;
  return quantity;
}

/**
 * Deterministic rank-order allocation (Decision D-008, §13.2–§13.4).
 *
 * Offers are taken strictly in rank order. An offer whose conditions cannot be met with
 * the quantity then available is passed over; quantity already granted to a higher rank
 * is never reduced or reordered. No search over alternative combinations is made (§13.3).
 */
export function allocateByRank(
  conditions: AllocationConditions,
  ranked: RankedOffer[],
): AllocationOutcome {
  if (ranked.length === 0) return { result: "no_winner", reason: "no_valid_offer", total: Frac.ZERO };

  const ordered = [...ranked].sort((a, b) => a.rank - b.rank);
  const grants: Grant[] = [];
  let available = conditions.qcap;

  for (const offer of ordered) {
    if (conditions.maxWinnerCount !== null && grants.length >= conditions.maxWinnerCount) break;
    if (!available.isPositive()) break;
    const quantity = grantFor(offer, available, conditions);
    if (!quantity) continue;
    grants.push({ offerId: offer.offerId, rank: offer.rank, quantity, price: offer.price });
    available = available.sub(quantity);
  }

  const total = conditions.qcap.sub(available);
  if (grants.length === 0) return { result: "no_winner", reason: "minimum_total_not_met", total };
  if (conditions.minTotalAllocation && total.lt(conditions.minTotalAllocation)) {
    return { result: "no_winner", reason: "minimum_total_not_met", total };
  }
  if (conditions.fullCompletionRequired && available.isPositive()) {
    return { result: "no_winner", reason: "full_completion_not_met", total };
  }
  return { result: "allocated", grants, total, remainder: available };
}

/**
 * Next reserve for released quantity (Decision D-039, §14.2–§14.4): the highest-ranked
 * offer not yet tried whose conditions the free quantity satisfies.
 */
export function nextReserve(
  conditions: AllocationConditions,
  ranked: RankedOffer[],
  alreadyTried: Set<string>,
  free: Frac,
): Grant | null {
  const ordered = [...ranked].sort((a, b) => a.rank - b.rank);
  for (const offer of ordered) {
    if (alreadyTried.has(offer.offerId)) continue;
    const quantity = grantFor(offer, free, conditions);
    if (quantity) return { offerId: offer.offerId, rank: offer.rank, quantity, price: offer.price };
  }
  return null;
}
