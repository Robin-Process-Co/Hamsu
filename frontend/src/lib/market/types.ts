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
  /** Product, bound specification and informational delivery terms (D-146, D-147). */
  categoryId?: string | null;
  productId?: string | null;
  templateVersionId?: string | null;
  /** Written when the draft is submitted; null on a draft. Participants receive public attributes only. */
  specification?: SpecificationSnapshot | null;
  packagingCode?: string | null;
  standardReference?: string | null;
  deliveryScope?: "domestic" | "international" | null;
  deliveryBasisCode?: string | null;
  deliveryCountry?: string | null;
  deliveryProvince?: string | null;
  deliveryCity?: string | null;
  deliveryStart?: string | null;
  deliveryEnd?: string | null;
  partialDeliveryAllowed?: boolean | null;
  inspectionRequirements?: string | null;
  qualityCertificates?: string | null;
  goodsPaymentTerms?: string | null;
  /** Organizer-only. */
  specifications?: Record<string, unknown>;
  documentRequirements?: OpportunityDocumentRequirement[];
  producer?: string | null;
  deliveryLocation?: string | null;
  /** True for the holder of a finalized allocation, who is shown the producer and exact location. */
  deliveryDetailsDisclosed?: boolean;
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
  categoryId: string | null;
  productId: string | null;
  packagingCode: string | null;
  standardReference: string | null;
  producer: string | null;
  specifications: Record<string, unknown>;
  documentRequirements: OpportunityDocumentRequirement[];
  deliveryScope: "domestic" | "international" | null;
  deliveryBasisCode: string | null;
  deliveryCountry: string | null;
  deliveryProvince: string | null;
  deliveryCity: string | null;
  deliveryLocation: string | null;
  deliveryStart: string | null;
  deliveryEnd: string | null;
  partialDeliveryAllowed: boolean | null;
  inspectionRequirements: string | null;
  qualityCertificates: string | null;
  goodsPaymentTerms: string | null;
}>;

export type Labelled = { labelFa: string; labelEn: string };

export type AttributeDataType =
  | "short_text" | "long_text" | "integer" | "decimal" | "numeric_range"
  | "single_select" | "multi_select" | "boolean" | "date" | "document_reference";

/** One technical attribute of a category template, or of a bound specification (then with `value`). */
export type SpecificationAttribute = Labelled & {
  key: string;
  dataType: AttributeDataType;
  unitLabel: string | null;
  helpFa: string | null;
  helpEn: string | null;
  required: boolean;
  minValue: string | null;
  maxValue: string | null;
  maxLength: number | null;
  options: Array<Labelled & { value: string }> | null;
  visibility: "public" | "organizer_and_admin";
  applicability?: "organizer_specification" | "participant_requirement";
  value?: unknown;
};

export type OpportunityDocumentRequirement = Labelled & {
  key: string;
  party: "organizer" | "participant";
  required: boolean;
  helpFa?: string | null;
  helpEn?: string | null;
  source?: "template" | "opportunity";
};

export type SpecificationSnapshot = {
  templateVersionId: string;
  templateVersionNo: number;
  category: Labelled & { categoryId: string; code: string; path: Labelled[] };
  product: { productId: string; nameFa: string; nameEn: string; grade: string | null; standardReference: string | null } | null;
  packaging: (Labelled & { code: string }) | null;
  deliveryBasis: (Labelled & { code: string; scope: string }) | null;
  quantityUnit: (Labelled & { code: string }) | null;
  priceUnit: (Labelled & { code: string }) | null;
  attributes: SpecificationAttribute[];
  participantRequirements: SpecificationAttribute[];
  documentRequirements: OpportunityDocumentRequirement[];
};

export type CatalogEntry = Labelled & { code: string; kind?: "quantity" | "price"; scope?: "domestic" | "international" };

export type CatalogTemplate = {
  templateVersionId: string;
  versionNo: number;
  quantityUnits: string[];
  priceUnits: string[];
  packagingCodes: string[];
  attributes: SpecificationAttribute[];
  documentRequirements: OpportunityDocumentRequirement[];
};

export type CatalogCategory = Labelled & {
  categoryId: string;
  parentCategoryId: string | null;
  code: string;
  descriptionFa: string | null;
  descriptionEn: string | null;
  template: CatalogTemplate | null;
};

export type CatalogProduct = {
  productId: string;
  categoryId: string;
  nameFa: string;
  nameEn: string;
  grade: string | null;
  standardReference: string | null;
};

/** The active catalog an organizer chooses from (D-146). */
export type Catalog = {
  categories: CatalogCategory[];
  products: CatalogProduct[];
  units: CatalogEntry[];
  packaging: CatalogEntry[];
  deliveryBases: CatalogEntry[];
};

/** A document as its viewer may see it. Scan and review status are sent only to the uploader. */
export type MarketDocument = {
  documentId: string;
  kind: "opportunity" | "offer";
  requirementKey: string | null;
  title: string | null;
  contentType: string;
  sizeBytes: number;
  filename?: string;
  scanStatus?: "pending" | "clean" | "infected" | "failed";
  reviewStatus?: "pending" | "approved" | "rejected";
  reviewReason?: string | null;
  inherited?: boolean;
  uploadedAt?: string;
};

export type ParticipantCompliance = {
  required: boolean;
  complete: boolean;
  declared: Record<string, unknown>;
  requirements: SpecificationAttribute[];
  documentRequirements: OpportunityDocumentRequirement[];
};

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
  /** Published automatic-bid limits; a null value means it is not published. */
  automaticBidPolicy?: { defaultIntervalSeconds: number | null; minIntervalSeconds: number | null };
  startTime: string;
  endTime: string;
  withdrawalDeadline: string | null;
  ruleVersion: string;
  /** Decision D-245: every offer is allocated whole or not at all; no partial terms are asked. */
  fullOfferOnly?: boolean;
  status: CompetitionStatus;
  /** The platform paused the open competition (Decision D-242); `status` stays "open". Absent means not paused. */
  paused?: boolean;
  outcomeReason: string | null;
  activeOfferCount: number;
  viewerIsOrganizer: boolean;
  /** Whether this account may submit offers here now. Guidance only; the server decides per offer. */
  viewerCanParticipate: boolean;
  /** Why not, as codes about the viewer's own account. `RESTRICTED` names no cause, and the page gives none. */
  viewerParticipationReasons?: string[];
  /** True when the opportunity asks declarations or documents of each participant (Decision D-146). */
  complianceRequired?: boolean;
  /** Whether this participant's declarations and documents are complete; null for other viewers. */
  viewerComplianceComplete?: boolean | null;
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
  /** Set while an active instruction submits nothing because a requirement of a manual offer is unmet. */
  holdReason?: "compliance_incomplete" | "participation_not_allowed" | "eligibility_unverified" | null;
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

export type ConfirmationState =
  | "announced" | "awaiting_you" | "awaiting_other_side" | "establishment_pending" | "established" | "lapsed" | "released" | "suspended";

/** One allocation as its own party reads it (Decision D-291). Nothing of the other side but whether it is pending. */
export type AllocationConfirmation = {
  allocationId: string;
  state: ConfirmationState;
  ownConfirmedAt: string | null;
  otherSidePending: boolean;
  /** Null while the window is held. */
  confirmDeadline: string | null;
  /** True while codes cannot be asked for: no window runs, and a full one starts once they can. */
  windowHeld: boolean;
  /** Set when a confirmed result that is still not established was referred to Hamsu. */
  referredAt: string | null;
  serverTime: string;
  establishedAt: string | null;
  endReason: string | null;
};

/** `alreadyVerified`: identity had verified this confirmation before, so no message was sent. */
export type ConfirmationCode =
  | { alreadyVerified: true }
  | {
      alreadyVerified: false;
      requestId: string;
      codeExpiresAt: string | null;
      resendAvailableAt: string | null;
      attemptsLeft: number | null;
      sendOutcome: "accepted" | "unknown";
    };

export type ResultConfirmation = {
  opportunityId: string;
  serverTime: string;
  /** The allocations one code would confirm now; the set has no id until a code is asked for it. */
  openSet: { setId: string | null; setVersion: number | null; allocationIds: string[] } | null;
  allocations: AllocationConfirmation[];
};

/** The fields one party of an established allocation sees of the other (Decision D-324), and no other. */
export type CounterpartyFields = {
  partyKind: "person" | "company";
  name: string | null;
  companyName: string | null;
  /** Null when the company has no active representative now; `contactMobile` is null then too. */
  representativeName: string | null;
  /** E.164, of any country. Null when no number is verified. */
  contactMobile: string | null;
  /** The account behind this side is, or was, a listed test account (D-362). False is not a statement that the party was checked. */
  syntheticTest: boolean;
};

export type CounterpartyView = {
  allocationId: string;
  establishedAt: string;
  side: "organizer" | "participant";
  /** Null is an answer: nothing can be shown about the other party now. */
  counterparty: CounterpartyFields | null;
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
  /** The platform paused the open competition (Decision D-242). Absent means not paused. */
  paused?: boolean;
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

/** Published attachment limits in bytes, 1 MB = 1,048,576 bytes (Decision D-156). Null: not published. */
export type DocumentLimits = { maxFileBytes: number | null; maxTotalBytes: number | null };
