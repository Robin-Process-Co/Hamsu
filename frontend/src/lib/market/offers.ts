import type { MyOfferRow } from "./types";

/**
 * Where one of the participant's offers stands, using only documented states: the offer
 * status (competition-rules.md §4.1, §15), the competition phase and outcome, and the
 * allocation status with its reserve-invitation flag (§14).
 */
export type OfferGroup =
  | "reserve" | "provisional" | "active" | "pending" | "confirmed" | "unsuccessful" | "withdrawn" | "invalidated";

/** Display order: what needs an answer first, then what is running, then what is settled. */
export const OFFER_GROUPS: readonly OfferGroup[] = [
  "reserve", "provisional", "active", "pending", "confirmed", "unsuccessful", "withdrawn", "invalidated",
];

export function offerGroup(row: MyOfferRow, nowMs: number): OfferGroup {
  if (row.status === "withdrawn") return "withdrawn";
  if (row.status === "invalidated") return "invalidated";
  if (row.allocation) {
    if (row.allocation.status === "finalized") return "confirmed";
    if (row.allocation.status === "released") return "unsuccessful";
    return row.allocation.reserveInvitation ? "reserve" : "provisional";
  }
  if (row.competitionPhase === "cancelled") return "unsuccessful";
  if (row.competitionPhase === "open") return nowMs < Date.parse(row.endTime) ? "active" : "pending";
  return row.competitionOutcome === "closed_allocated" || row.competitionOutcome === "closed_no_winner" ? "unsuccessful" : "pending";
}

/** True while the participant still has to answer a provisional allocation or reserve invitation. */
export function needsAnswer(row: MyOfferRow): boolean {
  return row.allocation?.status === "provisional" && !row.allocation.confirmedAt;
}
