export type OpportunityState =
  | "Draft" | "Pending approval" | "Published" | "Active" | "Ended"
  | "Allocating" | "Closed, allocated" | "Closed, no winner" | "Cancelled";

export type CompetitionMode = "auction" | "tender";

/** Terms of an opportunity as published to registered users. Amounts are decimal strings. */
export type Opportunity = {
  opportunityId: string;
  state: OpportunityState;
  title: string | null;
  mode: CompetitionMode | null;
  divisible: boolean;
  transactionCurrency: string;
  priceUnit: string | null;
  quantityUnit: string | null;
  quantityCap: string | null;
  minimumQuantity: string | null;
  quantityStep: string | null;
  basePrice: string | null;
  priceStep: string | null;
  maxPriceStep: string | null;
  priceWeight: string | null;
  quantityWeight: string | null;
  minAllocationQuantity: string | null;
  minTotalAllocation: string | null;
  maxWinnerCount: number | null;
  fullCompletionRequired: boolean;
  automaticExtensionEnabled: boolean;
  startTime: string | null;
  endTime: string | null;
  withdrawalDeadline: string | null;
  ruleVersion: string | null;
  parametersLockedAt: string | null;
  publishedAt: string | null;
  isRemainder: boolean;
  parentOpportunityId: string | null;
  closureReason: string | null;
  viewerIsOrganizer: boolean;
  /** Organizer-only. */
  rowVersion?: string;
  submittedAt?: string | null;
  lastRejection?: { reason: string; decidedAt: string } | null;
  history?: Array<{ from: string | null; to: string; actorType: string; reason: string | null; at: string }>;
};

export type Page<T> = { items: T[]; nextCursor: string | null };

export type DraftInput = Partial<{
  title: string | null;
  mode: CompetitionMode | null;
  divisible: boolean;
  transactionCurrency: string;
  priceUnit: string | null;
  quantityUnit: string | null;
  quantityCap: string;
  minimumQuantity: string | null;
  quantityStep: string | null;
  basePrice: string | null;
  priceStep: string | null;
  maxPriceStep: string | null;
  priceWeight: string | null;
  quantityWeight: string | null;
  minAllocationQuantity: string | null;
  minTotalAllocation: string | null;
  maxWinnerCount: number | null;
  fullCompletionRequired: boolean;
  automaticExtensionEnabled: boolean;
  startTime: string | null;
  endTime: string | null;
  withdrawalDeadline: string | null;
}>;

export type CompetitionStatus =
  | "scheduled" | "open" | "ended" | "allocating" | "closed_allocated" | "closed_no_winner" | "cancelled";

export type CompetitionState = {
  opportunityId: string;
  /** Display labels copied at publication; null for competitions published before they were kept. */
  title: string | null;
  priceUnit: string | null;
  quantityUnit: string | null;
  mode: CompetitionMode;
  divisible: boolean;
  transactionCurrency: string;
  basePrice: string;
  priceStep: string;
  maxPriceStep: string | null;
  quantityCap: string;
  minimumQuantity: string;
  quantityStep: string;
  priceWeight: string;
  quantityWeight: string;
  minAllocationQuantity: string | null;
  minTotalAllocation: string | null;
  maxWinnerCount: number | null;
  fullCompletionRequired: boolean;
  startTime: string;
  endTime: string;
  withdrawalDeadline: string | null;
  ruleVersion: string;
  status: CompetitionStatus;
  outcomeReason: string | null;
  activeOfferCount: number;
  viewerIsOrganizer: boolean;
  /** Whether this account may submit offers here now. Guidance only; the server decides per offer. */
  viewerCanParticipate: boolean;
  /** The only clock the countdown may use (competition-rules.md §4.5). */
  serverTime: string;
};

export type RankingEntry = {
  rank: number;
  alias: string;
  unitPrice: string;
  quantity: string;
  score: string;
  priceScore: string;
  quantityScore: string;
  submissionTime: string;
  mine: boolean;
};

export type RankingSnapshot = { opportunityId: string; version: string; serverTime: string; entries: RankingEntry[] };

export type OfferVersion = {
  versionId: string;
  versionNo: number;
  unitPrice: string;
  quantity: string;
  allOrNothing: boolean;
  minAcceptableQuantity: string | null;
  submissionTime: string;
  registrationNumber: string;
  automatic: boolean;
  effective: boolean;
};

export type AutomaticBidding = {
  status: "active" | "stopped" | "exhausted";
  limitPrice: string;
  intervalSeconds: number;
  nextCheckAt: string | null;
  stopReason: string | null;
};

export type MyOffer = {
  offer: {
    offerId: string;
    status: "active" | "withdrawn" | "invalidated";
    alias: string | null;
    rank: number | null;
    exitReason: string | null;
    exitedAt: string | null;
    currentVersionId: string | null;
  } | null;
  automaticBidding: AutomaticBidding | null;
  versions: OfferVersion[];
  rejections: Array<{
    attemptedUnitPrice: string | null;
    attemptedQuantity: string | null;
    reason: string;
    automatic: boolean;
    submissionTime: string;
  }>;
};

export type AllocationStatus = "provisional" | "finalized" | "released";

export type Allocation = {
  allocationId: string;
  opportunityId: string;
  alias: string;
  quantity: string;
  unitPrice: string;
  rank: number;
  status: AllocationStatus;
  reserveInvitation: boolean;
  reservationExpiresAt: string | null;
  confirmedAt: string | null;
  finalizedAt: string | null;
  releasedAt: string | null;
  releaseReason: string | null;
  mine: boolean;
};

export type AllocationList = {
  opportunityId: string;
  outcome: string | null;
  outcomeReason: string | null;
  onHold: boolean;
  items: Allocation[];
};

export type MyOfferRow = {
  offerId: string;
  opportunityId: string;
  title: string | null;
  priceUnit: string | null;
  quantityUnit: string | null;
  withdrawalDeadline: string | null;
  status: "active" | "withdrawn" | "invalidated";
  mode: CompetitionMode;
  transactionCurrency: string;
  unitPrice: string | null;
  quantity: string | null;
  versionNo: number | null;
  rank: number | null;
  startTime: string;
  endTime: string;
  competitionPhase: string;
  competitionOutcome: string | null;
  allocation: {
    allocationId: string;
    status: AllocationStatus;
    quantity: string;
    reserveInvitation: boolean;
    reservationExpiresAt: string | null;
    confirmedAt: string | null;
  } | null;
  updatedAt: string;
};

export type OfferInput = {
  opportunityId: string;
  unitPrice: string;
  quantity: string;
  allOrNothing?: boolean;
  minAcceptableQuantity?: string | null;
  acceptedRuleVersion: string;
};

export type OfferAck =
  | { status: "accepted"; versionNo: number; registrationNumber: string; submissionTime: string; rank: number | null }
  | { status: "rejected"; reason: string; submissionTime: string };
