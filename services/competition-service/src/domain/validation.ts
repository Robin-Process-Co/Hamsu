import { Frac } from "./decimal";
import type { CompetitionMode } from "./scoring";

/** Locked competition parameters used by offer validation. */
export type CompetitionParams = {
  mode: CompetitionMode;
  divisible: boolean;
  basePrice: Frac;
  priceStep: Frac;
  /** Auction only (competition-rules.md §5.5). */
  maxPriceStep: Frac | null;
  qcap: Frac;
  qmin: Frac;
  quantityStep: Frac;
  /** Decision D-245: no participant acceptance condition exists; every offer stands for its whole quantity. */
  fullOfferOnly?: boolean;
};

export type AcceptanceCondition = {
  allOrNothing: boolean;
  minAcceptableQuantity: Frac | null;
};

export type OfferTerms = AcceptanceCondition & {
  price: Frac;
  quantity: Frac;
};

export type RejectionCode =
  | "PRICE_NOT_POSITIVE"
  | "PRICE_OFF_GRID"
  | "PRICE_WRONG_DIRECTION"
  | "PRICE_STEP_ABOVE_MAXIMUM"
  | "QUANTITY_NOT_POSITIVE"
  | "QUANTITY_ABOVE_CAP"
  | "QUANTITY_BELOW_MINIMUM"
  | "QUANTITY_OFF_GRID"
  | "QUANTITY_MUST_COVER_WHOLE"
  | "QUANTITY_LOCKED"
  | "QUANTITY_DECREASE"
  | "ACCEPTANCE_CONDITION_INVALID"
  | "PARTIAL_ACCEPTANCE_NOT_ALLOWED"
  | "REVISION_WITHOUT_CHANGE";

export type ValidationResult = { ok: true } | { ok: false; code: RejectionCode };

const reject = (code: RejectionCode): ValidationResult => ({ ok: false, code });

/** §5.5: the price lies on the absolute grid from the base price, on the correct side. */
export function isOnPriceGrid(params: CompetitionParams, price: Frac): boolean {
  const distance = params.mode === "auction"
    ? price.sub(params.basePrice)
    : params.basePrice.sub(price);
  if (!distance.isPositive()) return false;
  return distance.div(params.priceStep).isInteger();
}

/** §5.5A: `Q = Qmin + n × quantity_step`, `n ≥ 0`, within `0 < Q ≤ Qcap`. */
export function isOnQuantityGrid(params: CompetitionParams, quantity: Frac): boolean {
  if (!quantity.isPositive() || quantity.gt(params.qcap) || quantity.lt(params.qmin)) return false;
  return quantity.sub(params.qmin).div(params.quantityStep).isInteger();
}

/**
 * Validates an initial offer (`previous` null) or a revision against competition-rules.md
 * §4.3, §5.1–§5.5A and §12.2. The same rules apply to manual and automatic submissions.
 */
export function validateOffer(
  params: CompetitionParams,
  previous: OfferTerms | null,
  next: OfferTerms,
): ValidationResult {
  if (!next.price.isPositive()) return reject("PRICE_NOT_POSITIVE");
  if (!next.quantity.isPositive()) return reject("QUANTITY_NOT_POSITIVE");

  // Quantity: cap, minimum, grid (§4.3, §5.5A).
  if (next.quantity.gt(params.qcap)) return reject("QUANTITY_ABOVE_CAP");
  if (next.quantity.lt(params.qmin)) return reject("QUANTITY_BELOW_MINIMUM");
  if (!isOnQuantityGrid(params, next.quantity)) return reject("QUANTITY_OFF_GRID");
  // §2.3: an indivisible offer covers the entire opportunity quantity.
  if (!params.divisible && !next.quantity.eq(params.qcap)) return reject("QUANTITY_MUST_COVER_WHOLE");

  // Price: direction from base and grid (§5.1, §5.2, §5.5).
  const fromBase = params.mode === "auction"
    ? next.price.sub(params.basePrice)
    : params.basePrice.sub(next.price);
  if (!fromBase.isPositive()) return reject("PRICE_WRONG_DIRECTION");
  if (!isOnPriceGrid(params, next.price)) return reject("PRICE_OFF_GRID");

  // Participant acceptance (§12.2) exists only for divisible opportunities under the earlier rules. Under
  // D-245 it does not exist: the whole offered quantity or nothing, and no smaller acceptable quantity.
  if (params.fullOfferOnly) {
    if (!next.allOrNothing || next.minAcceptableQuantity) return reject("PARTIAL_ACCEPTANCE_NOT_ALLOWED");
  } else if (next.allOrNothing && next.minAcceptableQuantity) {
    return reject("ACCEPTANCE_CONDITION_INVALID");
  } else if (!params.divisible && (next.allOrNothing || next.minAcceptableQuantity)) {
    return reject("ACCEPTANCE_CONDITION_INVALID");
  }
  if (!params.fullOfferOnly && next.minAcceptableQuantity) {
    if (!next.minAcceptableQuantity.isPositive() || next.minAcceptableQuantity.gt(next.quantity)) {
      return reject("ACCEPTANCE_CONDITION_INVALID");
    }
  }

  if (!previous) return { ok: true };

  // Revision rules compare with the actor's own latest valid offer (§5.1–§5.3).
  const improvement = params.mode === "auction"
    ? next.price.sub(previous.price)
    : previous.price.sub(next.price);
  if (improvement.n < 0n) return reject("PRICE_WRONG_DIRECTION");
  if (improvement.isPositive()) {
    // Both prices are on the grid, so any improvement is already at least one step.
    if (params.mode === "auction" && params.maxPriceStep && improvement.gt(params.maxPriceStep)) {
      return reject("PRICE_STEP_ABOVE_MAXIMUM");
    }
  }

  const quantityChange = next.quantity.cmp(previous.quantity);
  if (!params.divisible && quantityChange !== 0) return reject("QUANTITY_LOCKED");
  if (quantityChange < 0) return reject("QUANTITY_DECREASE");

  if (!improvement.isPositive() && quantityChange === 0) return reject("REVISION_WITHOUT_CHANGE");
  return { ok: true };
}
