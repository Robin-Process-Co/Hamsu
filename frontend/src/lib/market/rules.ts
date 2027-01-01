import { addDecimal, compareDecimal, isOnGrid, subtractDecimal } from "./decimal";
import type { CompetitionState, OfferVersion } from "./types";

/**
 * Early hints for an offer the participant is typing, using the published parameters.
 *
 * The codes are the server's own rejection codes (competition-rules.md §5). These hints save
 * a round trip; they never decide anything. Only the server's answer accepts or rejects.
 */
export type OfferHint =
  | "PRICE_OFF_GRID" | "PRICE_WRONG_DIRECTION" | "PRICE_STEP_ABOVE_MAXIMUM"
  | "QUANTITY_ABOVE_CAP" | "QUANTITY_BELOW_MINIMUM" | "QUANTITY_OFF_GRID" | "QUANTITY_MUST_COVER_WHOLE"
  | "QUANTITY_LOCKED" | "QUANTITY_DECREASE" | "REVISION_WITHOUT_CHANGE";

type Params = Pick<
  CompetitionState,
  "mode" | "divisible" | "basePrice" | "priceStep" | "maxPriceStep" | "quantityCap" | "minimumQuantity" | "quantityStep"
>;
type Current = Pick<OfferVersion, "unitPrice" | "quantity"> | null;

/** Positive when `price` is better than `reference` for this mode (higher in auction, lower in tender). */
function improvement(mode: Params["mode"], price: string, reference: string): string {
  return mode === "auction" ? subtractDecimal(price, reference) : subtractDecimal(reference, price);
}

/** Decision D-242: while it is paused nothing can be submitted, changed or withdrawn. The server decides; this only closes the controls. */
export const isPaused = (state: Pick<CompetitionState, "status" | "paused">): boolean => state.status === "open" && state.paused === true;

/** The reasons the page has words for, each with the page where the account can act on it, when there is one. */
export const PARTICIPATION_REASONS: Readonly<Record<string, string | null>> = {
  ACCOUNT_NOT_ACTIVE: "/auth/support", IDENTITY_NOT_VERIFIED: "/verification", TRADING_PARTY_NOT_ESTABLISHED: "/verification", TRADING_PARTY_SUPERSEDED: "/auth/support",
  REPRESENTATIVE_NOT_AUTHORIZED: "/verification", REPRESENTED_PARTY_AMBIGUOUS: "/auth/support", FEE_DEBT_UNKNOWN: null, FEE_DEBT_OVERDUE: "/auth/support",
  LEGAL_TEXT_NOT_ACCEPTED: "/account/legal", ELIGIBILITY_CHECKS_INCOMPLETE: null, PARTICIPATION_NOT_ACTIVATED: null, RESTRICTED: "/auth/support",
};

/** What the page says about a refusal. A code without words, and a refusal without a code, is said as `RESTRICTED`: no cause is guessed. */
export function participationReasons(codes: readonly string[] | undefined): string[] {
  const known = (codes ?? []).map((code) => (Object.hasOwn(PARTICIPATION_REASONS, code) ? code : "RESTRICTED"));
  return known.length ? [...new Set(known)] : ["RESTRICTED"];
}

export function offerHints(params: Params, current: Current, price: string, quantity: string): OfferHint[] {
  const hints: OfferHint[] = [];
  if (compareDecimal(quantity, params.quantityCap) > 0) hints.push("QUANTITY_ABOVE_CAP");
  else if (compareDecimal(quantity, params.minimumQuantity) < 0) hints.push("QUANTITY_BELOW_MINIMUM");
  else if (!params.divisible && compareDecimal(quantity, params.quantityCap) !== 0) hints.push("QUANTITY_MUST_COVER_WHOLE");
  else if (!isOnGrid(quantity, params.minimumQuantity, params.quantityStep)) hints.push("QUANTITY_OFF_GRID");

  const fromBase = improvement(params.mode, price, params.basePrice);
  if (compareDecimal(fromBase.replace(/^-/, ""), "0") === 0 || fromBase.startsWith("-")) hints.push("PRICE_WRONG_DIRECTION");
  else if (!isOnGrid(price, params.basePrice, params.priceStep)) hints.push("PRICE_OFF_GRID");

  if (current) {
    const gain = improvement(params.mode, price, current.unitPrice);
    const quantityChange = compareDecimal(quantity, current.quantity);
    if (gain.startsWith("-")) {
      if (!hints.includes("PRICE_WRONG_DIRECTION")) hints.push("PRICE_WRONG_DIRECTION");
    } else if (params.maxPriceStep && compareDecimal(gain, params.maxPriceStep) > 0) {
      hints.push("PRICE_STEP_ABOVE_MAXIMUM");
    }
    if (!params.divisible && quantityChange !== 0) hints.push("QUANTITY_LOCKED");
    else if (quantityChange < 0) hints.push("QUANTITY_DECREASE");
    if (compareDecimal(gain, "0") === 0 && quantityChange === 0) hints.push("REVISION_WITHOUT_CHANGE");
  }
  return hints;
}

/** The nearest valid price one step better than the current offer, or than the base price. */
export function nextPrice(params: Params, current: Current): string | null {
  const reference = current?.unitPrice ?? params.basePrice;
  if (params.mode === "auction") return addDecimal(reference, params.priceStep);
  const lower = subtractDecimal(reference, params.priceStep);
  return lower.startsWith("-") || compareDecimal(lower, "0") === 0 ? null : lower;
}
