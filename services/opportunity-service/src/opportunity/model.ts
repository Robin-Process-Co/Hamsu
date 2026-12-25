import { fromNumeric } from "../domain/decimal";

export type OpportunityState =
  | "Draft" | "Pending approval" | "Published" | "Active" | "Ended"
  | "Allocating" | "Closed, allocated" | "Closed, no winner" | "Cancelled";

/** Row as selected with `SELECT_COLUMNS` (NUMERIC columns cast to text). */
export type OpportunityRow = {
  opportunity_id: string;
  organizer_party_id: string;
  created_by_account_id: string;
  state: OpportunityState;
  title: string | null;
  competition_mode: "auction" | "tender" | null;
  divisible: boolean;
  transaction_currency: string;
  price_unit: string | null;
  quantity_unit: string | null;
  qcap: string;
  qmin: string | null;
  quantity_step: string | null;
  base_price: string | null;
  price_step: string | null;
  max_price_step: string | null;
  price_weight: string | null;
  quantity_weight: string | null;
  min_allocation_quantity: string | null;
  min_total_allocation: string | null;
  max_winner_count: number | null;
  full_completion_required: boolean;
  automatic_extension_enabled: boolean;
  start_time: Date | null;
  end_time: Date | null;
  withdrawal_deadline: Date | null;
  rule_version: string | null;
  bound_config_version_id: string | null;
  /** Decision D-155: set once at publication. */
  fee_conditions: Record<string, unknown> | null;
  fee_config_version_id: string | null;
  parameters_locked_at: Date | null;
  submitted_at: Date | null;
  published_at: Date | null;
  parent_opportunity_id: string | null;
  is_remainder: boolean;
  closure_reason: string | null;
  row_version: string;
  created_at: Date;
  updated_at: Date;
  category_id: string | null;
  product_id: string | null;
  template_version_id: string | null;
  specification_values: Record<string, unknown>;
  specification_snapshot: SpecificationSnapshot | null;
  document_requirements: OpportunityDocumentRequirement[];
  packaging_code: string | null;
  standard_reference: string | null;
  producer: string | null;
  delivery_scope: "domestic" | "international" | null;
  delivery_basis_code: string | null;
  delivery_country: string | null;
  delivery_province: string | null;
  delivery_city: string | null;
  delivery_location: string | null;
  delivery_start: string | null;
  delivery_end: string | null;
  partial_delivery_allowed: boolean | null;
  inspection_requirements: string | null;
  quality_certificates: string | null;
  goods_payment_terms: string | null;
};

type Label = { labelFa: string; labelEn: string };

/** A document the organizer asks for on this opportunity, in addition to the category template's. */
export type OpportunityDocumentRequirement = Label & {
  key: string; party: "organizer" | "participant"; required: boolean;
};

export type SnapshotAttribute = Label & {
  key: string; dataType: string; unitLabel: string | null; helpFa: string | null; helpEn: string | null;
  required: boolean; minValue: string | null; maxValue: string | null; maxLength: number | null;
  options: Array<Label & { value: string }> | null;
  visibility: "public" | "organizer_and_admin"; value?: unknown;
};

/**
 * What was bound when the draft was submitted for approval (Decision D-146). It carries the
 * labels as they were, so a later catalog edit cannot change what a published opportunity says.
 */
export type SpecificationSnapshot = {
  templateVersionId: string;
  templateVersionNo: number;
  category: Label & { categoryId: string; code: string; path: Label[] };
  product: { productId: string; nameFa: string; nameEn: string; grade: string | null; standardReference: string | null } | null;
  packaging: (Label & { code: string }) | null;
  deliveryBasis: (Label & { code: string; scope: string }) | null;
  quantityUnit: (Label & { code: string }) | null;
  priceUnit: (Label & { code: string }) | null;
  attributes: SnapshotAttribute[];
  participantRequirements: SnapshotAttribute[];
  documentRequirements: Array<OpportunityDocumentRequirement & { helpFa: string | null; helpEn: string | null; source: "template" | "opportunity" }>;
};

export const SELECT_COLUMNS = `
  opportunity_id, organizer_party_id, created_by_account_id, state, title, competition_mode, divisible,
  transaction_currency, price_unit, quantity_unit, qcap::text, qmin::text, quantity_step::text, base_price::text,
  price_step::text, max_price_step::text, price_weight::text, quantity_weight::text, min_allocation_quantity::text,
  min_total_allocation::text, max_winner_count, full_completion_required, automatic_extension_enabled, start_time,
  end_time, withdrawal_deadline, rule_version, bound_config_version_id, fee_conditions, fee_config_version_id,
  parameters_locked_at, submitted_at,
  published_at, parent_opportunity_id, is_remainder, closure_reason, row_version::text, created_at, updated_at,
  category_id, product_id, template_version_id, specification_values, specification_snapshot, document_requirements,
  packaging_code, standard_reference, producer, delivery_scope, delivery_basis_code, delivery_country,
  delivery_province, delivery_city, delivery_location, delivery_start::text, delivery_end::text,
  partial_delivery_allowed, inspection_requirements, quality_certificates, goods_payment_terms`;

const dec = (value: string | null) => fromNumeric(value)?.toDecimal() ?? null;
const iso = (value: Date | null) => (value ? value.toISOString() : null);

/** States in which the opportunity is visible in the marketplace to registered users. */
export const PUBLIC_STATES: OpportunityState[] = [
  "Published", "Active", "Ended", "Allocating", "Closed, allocated", "Closed, no winner", "Cancelled",
];

/**
 * The bound specification as a participant may read it: attributes marked
 * `organizer_and_admin` are left out (anonymity, Decision D-113).
 */
export function publicSpecification(snapshot: SpecificationSnapshot | null): SpecificationSnapshot | null {
  if (!snapshot) return null;
  return { ...snapshot, attributes: snapshot.attributes.filter((a) => a.visibility === "public") };
}

/**
 * Terms shown to participants before they submit an offer. The organizer's identity is not
 * part of this view; only whether the viewer is the organizer. The producer and the precise
 * delivery location can identify the organizer, so they are owner- and Admin-only (D-147).
 */
export function opportunityView(row: OpportunityRow, viewerPartyId: string | null) {
  return {
    opportunityId: row.opportunity_id,
    state: row.state,
    title: row.title,
    mode: row.competition_mode,
    divisible: row.divisible,
    transactionCurrency: row.transaction_currency,
    priceUnit: row.price_unit,
    quantityUnit: row.quantity_unit,
    quantityCap: dec(row.qcap),
    minimumQuantity: dec(row.qmin),
    quantityStep: dec(row.quantity_step),
    basePrice: dec(row.base_price),
    priceStep: dec(row.price_step),
    maxPriceStep: dec(row.max_price_step),
    priceWeight: dec(row.price_weight),
    quantityWeight: dec(row.quantity_weight),
    minAllocationQuantity: dec(row.min_allocation_quantity),
    minTotalAllocation: dec(row.min_total_allocation),
    maxWinnerCount: row.max_winner_count,
    fullCompletionRequired: row.full_completion_required,
    automaticExtensionEnabled: row.automatic_extension_enabled,
    startTime: iso(row.start_time),
    endTime: iso(row.end_time),
    withdrawalDeadline: iso(row.withdrawal_deadline),
    ruleVersion: row.rule_version,
    feeConditions: row.fee_conditions,
    parametersLockedAt: iso(row.parameters_locked_at),
    publishedAt: iso(row.published_at),
    isRemainder: row.is_remainder,
    parentOpportunityId: row.parent_opportunity_id,
    closureReason: row.closure_reason,
    categoryId: row.category_id,
    productId: row.product_id,
    templateVersionId: row.template_version_id,
    specification: publicSpecification(row.specification_snapshot),
    packagingCode: row.packaging_code,
    standardReference: row.standard_reference,
    deliveryScope: row.delivery_scope,
    deliveryBasisCode: row.delivery_basis_code,
    deliveryCountry: row.delivery_country,
    deliveryProvince: row.delivery_province,
    deliveryCity: row.delivery_city,
    deliveryStart: row.delivery_start,
    deliveryEnd: row.delivery_end,
    partialDeliveryAllowed: row.partial_delivery_allowed,
    inspectionRequirements: row.inspection_requirements,
    qualityCertificates: row.quality_certificates,
    goodsPaymentTerms: row.goods_payment_terms,
    viewerIsOrganizer: viewerPartyId !== null && row.organizer_party_id === viewerPartyId,
  };
}

/** True when the bound specification asks participants for a required declaration or document. */
export function participantComplianceRequired(snapshot: SpecificationSnapshot | null): boolean {
  if (!snapshot) return false;
  return snapshot.participantRequirements.some((a) => a.required)
    || snapshot.documentRequirements.some((d) => d.party === "participant" && d.required);
}

/** Organizer-only additions: editing token and workflow timestamps. */
export function ownerView(row: OpportunityRow) {
  return {
    ...opportunityView(row, row.organizer_party_id),
    specification: row.specification_snapshot,
    specifications: row.specification_values,
    documentRequirements: row.document_requirements,
    producer: row.producer,
    deliveryLocation: row.delivery_location,
    rowVersion: row.row_version,
    submittedAt: iso(row.submitted_at),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/** Parameter set carried by `opportunity.published` and frozen in `published_parameters`. */
export function parameterPayload(row: OpportunityRow) {
  return {
    opportunity_id: row.opportunity_id,
    organizer_party_id: row.organizer_party_id,
    title: row.title,
    competition_mode: row.competition_mode,
    divisible: row.divisible,
    transaction_currency: row.transaction_currency,
    price_unit: row.price_unit,
    quantity_unit: row.quantity_unit,
    qcap: dec(row.qcap),
    qmin: dec(row.qmin),
    quantity_step: dec(row.quantity_step),
    base_price: dec(row.base_price),
    price_step: dec(row.price_step),
    max_price_step: dec(row.max_price_step),
    price_weight: dec(row.price_weight),
    quantity_weight: dec(row.quantity_weight),
    min_allocation_quantity: dec(row.min_allocation_quantity),
    min_total_allocation: dec(row.min_total_allocation),
    max_winner_count: row.max_winner_count,
    full_completion_required: row.full_completion_required,
    automatic_extension_enabled: row.automatic_extension_enabled,
    is_remainder: row.is_remainder,
    parent_opportunity_id: row.parent_opportunity_id,
    start_time: iso(row.start_time),
    end_time: iso(row.end_time),
    withdrawal_deadline: iso(row.withdrawal_deadline),
    rule_version: row.rule_version,
    // Decision D-155: the announced fee conditions and the configuration version they came from.
    fee_conditions: row.fee_conditions,
    // Whether an offer needs the participant's compliance to be complete first (D-148).
    participant_compliance_required: participantComplianceRequired(row.specification_snapshot),
  };
}
