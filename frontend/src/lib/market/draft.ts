import { allowedPackaging, allowedUnits, attributeProblems, findCategory, organizerAttributes } from "./catalog";
import { addDecimal, compareDecimal, isOnGrid, parseDecimal } from "./decimal";
import type { Catalog, DraftInput, Opportunity, OpportunityDocumentRequirement } from "./types";

/**
 * Staged entry of an opportunity draft. The stages contain only fields the documents define
 * (competition-rules.md §3; opportunity-publishing.md §2; Decisions D-146 to D-148). Product,
 * specification and delivery fields live inside the existing six stages, not in new ones.
 */

export const DECIMAL_FIELDS = [
  "quantityCap", "minimumQuantity", "quantityStep", "basePrice", "priceStep", "maxPriceStep",
  "priceWeight", "quantityWeight", "minAllocationQuantity", "minTotalAllocation",
] as const;
export const TIME_FIELDS = ["startTime", "endTime", "withdrawalDeadline"] as const;
export type DecimalField = (typeof DECIMAL_FIELDS)[number];
export type TimeField = (typeof TIME_FIELDS)[number];

/** Text as typed; time fields hold a UTC instant or an empty string. */
export type FormValues = Record<DecimalField | TimeField, string> & {
  title: string;
  mode: "" | "auction" | "tender";
  divisible: boolean;
  transactionCurrency: string;
  priceUnit: string;
  quantityUnit: string;
  maxWinnerCount: string;
  fullCompletionRequired: boolean;
  automaticExtensionEnabled: boolean;
  categoryId: string;
  productId: string;
  packagingCode: string;
  standardReference: string;
  producer: string;
  /** Attribute values as typed, keyed by attribute key. */
  specifications: Record<string, unknown>;
  /** Documents this opportunity asks for besides the category template's. */
  documentRequirements: OpportunityDocumentRequirement[];
  deliveryScope: "" | "domestic" | "international";
  deliveryBasisCode: string;
  deliveryCountry: string;
  deliveryProvince: string;
  deliveryCity: string;
  deliveryLocation: string;
  /** Calendar dates as `YYYY-MM-DD`, or an empty string. */
  deliveryStart: string;
  deliveryEnd: string;
  partialDeliveryAllowed: "" | "yes" | "no";
  inspectionRequirements: string;
  qualityCertificates: string;
  goodsPaymentTerms: string;
};
export type FieldName = keyof FormValues;

export const STEPS = [
  { key: "opportunity", fields: ["title", "mode", "divisible", "categoryId", "productId", "packagingCode", "standardReference", "producer", "specifications"] },
  { key: "quantity", fields: ["quantityCap", "quantityUnit", "minimumQuantity", "quantityStep"] },
  { key: "pricing", fields: ["transactionCurrency", "priceUnit", "basePrice", "priceStep", "maxPriceStep"] },
  { key: "rules", fields: ["priceWeight", "quantityWeight", "minAllocationQuantity", "minTotalAllocation", "maxWinnerCount", "fullCompletionRequired", "automaticExtensionEnabled"] },
  {
    key: "schedule",
    fields: [
      "startTime", "endTime", "withdrawalDeadline", "deliveryScope", "deliveryBasisCode", "deliveryCountry", "deliveryProvince",
      "deliveryCity", "deliveryLocation", "deliveryStart", "deliveryEnd", "partialDeliveryAllowed", "inspectionRequirements",
      "qualityCertificates", "goodsPaymentTerms",
    ],
  },
  { key: "review", fields: [] },
] as const satisfies ReadonlyArray<{ key: string; fields: readonly FieldName[] }>;
export type StepKey = (typeof STEPS)[number]["key"];

/** Fields the server requires before a draft can be submitted for approval. */
const REQUIRED: readonly FieldName[] = [
  "title", "mode", "categoryId", "quantityCap", "quantityUnit", "minimumQuantity", "quantityStep", "transactionCurrency", "priceUnit",
  "basePrice", "priceStep", "priceWeight", "quantityWeight", "startTime", "endTime",
];
export const isRequired = (field: FieldName) => REQUIRED.includes(field);

/** A field that does not apply to the chosen type is hidden and sent as empty. */
export function applies(field: FieldName, values: Pick<FormValues, "mode" | "divisible"> & Partial<Pick<FormValues, "deliveryScope">>): boolean {
  if (field === "deliveryBasisCode") return Boolean(values.deliveryScope);
  if (field === "maxPriceStep") return values.mode === "auction";
  if (field === "minAllocationQuantity" || field === "minTotalAllocation" || field === "maxWinnerCount" || field === "fullCompletionRequired") {
    return values.divisible;
  }
  return true;
}

export function initialValues(item: Opportunity | null): FormValues {
  const text = (value: string | null | undefined) => value ?? "";
  return {
    title: text(item?.title),
    mode: item?.mode ?? "",
    divisible: item?.divisible ?? true,
    transactionCurrency: item?.transactionCurrency ?? "IRR",
    priceUnit: text(item?.priceUnit),
    quantityUnit: text(item?.quantityUnit),
    quantityCap: text(item?.quantityCap),
    minimumQuantity: text(item?.minimumQuantity),
    quantityStep: text(item?.quantityStep),
    basePrice: text(item?.basePrice),
    priceStep: text(item?.priceStep),
    maxPriceStep: text(item?.maxPriceStep),
    priceWeight: text(item?.priceWeight),
    quantityWeight: text(item?.quantityWeight),
    minAllocationQuantity: text(item?.minAllocationQuantity),
    minTotalAllocation: text(item?.minTotalAllocation),
    maxWinnerCount: item?.maxWinnerCount ? String(item.maxWinnerCount) : "",
    fullCompletionRequired: item?.fullCompletionRequired ?? false,
    automaticExtensionEnabled: item?.automaticExtensionEnabled ?? false,
    startTime: text(item?.startTime),
    endTime: text(item?.endTime),
    withdrawalDeadline: text(item?.withdrawalDeadline),
    categoryId: text(item?.categoryId),
    productId: text(item?.productId),
    packagingCode: text(item?.packagingCode),
    standardReference: text(item?.standardReference),
    producer: text(item?.producer),
    specifications: { ...(item?.specifications ?? {}) },
    documentRequirements: [...(item?.documentRequirements ?? [])],
    deliveryScope: item?.deliveryScope ?? "",
    deliveryBasisCode: text(item?.deliveryBasisCode),
    deliveryCountry: text(item?.deliveryCountry),
    deliveryProvince: text(item?.deliveryProvince),
    deliveryCity: text(item?.deliveryCity),
    deliveryLocation: text(item?.deliveryLocation),
    deliveryStart: text(item?.deliveryStart),
    deliveryEnd: text(item?.deliveryEnd),
    partialDeliveryAllowed: item?.partialDeliveryAllowed === true ? "yes" : item?.partialDeliveryAllowed === false ? "no" : "",
    inspectionRequirements: text(item?.inspectionRequirements),
    qualityCertificates: text(item?.qualityCertificates),
    goodsPaymentTerms: text(item?.goodsPaymentTerms),
  };
}

const TERM_TEXT = [
  "standardReference", "producer", "deliveryCountry", "deliveryProvince", "deliveryCity", "deliveryLocation",
  "inspectionRequirements", "qualityCertificates", "goodsPaymentTerms",
] as const;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Turns the form into the API payload, or returns the fields whose text is not a valid value. */
export function toDraftInput(values: FormValues, catalog: Catalog | null = null): { input: DraftInput; invalid: string[] } {
  const invalid: string[] = [];
  const input: DraftInput = {
    title: values.title.trim() || null,
    mode: values.mode || null,
    divisible: values.divisible,
    transactionCurrency: values.transactionCurrency.trim().toUpperCase(),
    priceUnit: values.priceUnit.trim() || null,
    quantityUnit: values.quantityUnit.trim() || null,
    fullCompletionRequired: applies("fullCompletionRequired", values) && values.fullCompletionRequired,
    automaticExtensionEnabled: values.automaticExtensionEnabled,
    categoryId: values.categoryId || null,
    productId: values.productId || null,
    packagingCode: values.packagingCode || null,
    deliveryScope: values.deliveryScope || null,
    deliveryBasisCode: values.deliveryScope ? values.deliveryBasisCode || null : null,
    partialDeliveryAllowed: values.partialDeliveryAllowed === "" ? null : values.partialDeliveryAllowed === "yes",
    documentRequirements: values.documentRequirements,
  };
  for (const field of TERM_TEXT) input[field] = values[field].trim() || null;
  for (const field of ["deliveryStart", "deliveryEnd"] as const) {
    if (!values[field]) input[field] = null;
    else if (DAY.test(values[field])) input[field] = values[field];
    else invalid.push(field);
  }
  // Attribute values are sent only when the category's template is known, so a draft opened
  // while the catalog is unavailable keeps what it already stores.
  const category = findCategory(catalog, values.categoryId);
  if (!values.categoryId) input.specifications = {};
  else if (category?.template) {
    const checked = attributeProblems(organizerAttributes(category.template), values.specifications, false);
    if (Object.keys(checked.problems).length > 0) invalid.push("specifications");
    else input.specifications = checked.values;
  }
  if (!/^[A-Z]{3}$/.test(input.transactionCurrency ?? "")) invalid.push("transactionCurrency");
  for (const field of DECIMAL_FIELDS) {
    const raw = applies(field, values) ? values[field].trim() : "";
    if (!raw) {
      if (field === "quantityCap") invalid.push(field);
      else input[field] = null;
      continue;
    }
    const parsed = parseDecimal(raw);
    if (parsed === null || compareDecimal(parsed, "0") <= 0) invalid.push(field);
    else (input as Record<string, unknown>)[field] = parsed;
  }
  for (const field of TIME_FIELDS) {
    const raw = values[field];
    if (!raw) input[field] = null;
    else if (Number.isNaN(Date.parse(raw))) invalid.push(field);
    else input[field] = new Date(raw).toISOString();
  }
  const winners = applies("maxWinnerCount", values) ? values.maxWinnerCount.trim() : "";
  if (!winners) input.maxWinnerCount = null;
  else if (/^[1-9]\d{0,5}$/.test(parseDecimal(winners) ?? "")) input.maxWinnerCount = Number(parseDecimal(winners));
  else invalid.push("maxWinnerCount");
  return { input, invalid };
}

export type Problems = Partial<Record<FieldName, string>>;

/**
 * Problems of the whole draft, keyed by field, using the server's own submission codes
 * (opportunity-service `submissionProblems`) plus INVALID for text that is not a value.
 * It lets each stage explain itself before a round trip; the server still decides.
 */
export function draftProblems(values: FormValues, catalog: Catalog | null = null): Problems {
  const problems: Problems = {};
  const { input, invalid } = toDraftInput(values, catalog);
  for (const field of invalid) problems[field as FieldName] = "INVALID";
  for (const field of REQUIRED) {
    const value = values[field] as string | boolean;
    if (!problems[field] && applies(field, values) && (typeof value === "string" ? value.trim() === "" : false)) problems[field] = "REQUIRED";
  }
  const set = (field: FieldName, code: string) => {
    if (!problems[field]) problems[field] = code;
  };
  const { quantityCap: cap, minimumQuantity: min, quantityStep: step, basePrice: base, priceStep, maxPriceStep, priceWeight, quantityWeight } = input;
  // Decisions D-235, D-244: every quantity is an exact multiple of the step. Nothing is rounded for the organizer.
  // First among the quantity checks: it is the one shown at once and the one that keeps a draft from being stored.
  if (step && compareDecimal(step, "0") > 0) {
    for (const [field, value] of [["quantityCap", cap], ["minimumQuantity", min], ["minAllocationQuantity", input.minAllocationQuantity], ["minTotalAllocation", input.minTotalAllocation]] as const) {
      if (value && !isOnGrid(value, "0", step)) set(field, "NOT_A_MULTIPLE_OF_QUANTITY_STEP");
    }
  }
  if (priceWeight && quantityWeight && compareDecimal(addDecimal(priceWeight, quantityWeight), "100") !== 0) set("priceWeight", "WEIGHTS_MUST_TOTAL_100");
  if (cap && min && compareDecimal(min, cap) > 0) set("minimumQuantity", "ABOVE_QUANTITY_CAP");
  else if (!values.divisible && cap && min && step && !isOnGrid(cap, min, step)) set("quantityCap", "CAP_OFF_QUANTITY_GRID");
  if (maxPriceStep && priceStep && !isOnGrid(maxPriceStep, "0", priceStep)) set("maxPriceStep", "NOT_A_MULTIPLE_OF_PRICE_STEP");
  if (values.mode === "tender" && base && priceStep && compareDecimal(base, priceStep) <= 0) set("priceStep", "NO_VALID_PRICE_BELOW_BASE");
  if (cap && input.minAllocationQuantity && compareDecimal(input.minAllocationQuantity, cap) > 0) set("minAllocationQuantity", "ABOVE_QUANTITY_CAP");
  if (cap && input.minTotalAllocation && compareDecimal(input.minTotalAllocation, cap) > 0) set("minTotalAllocation", "ABOVE_QUANTITY_CAP");
  if (input.startTime && input.endTime && Date.parse(input.endTime) <= Date.parse(input.startTime)) set("endTime", "END_NOT_AFTER_START");
  if (input.withdrawalDeadline && input.endTime && Date.parse(input.withdrawalDeadline) > Date.parse(input.endTime)) set("withdrawalDeadline", "AFTER_END");
  if (input.deliveryStart && input.deliveryEnd && input.deliveryEnd < input.deliveryStart) set("deliveryEnd", "DELIVERY_END_BEFORE_START");
  // Catalog checks mirror the binding at submission (opportunity-service `bindSpecification`).
  if (catalog && values.categoryId) {
    const category = findCategory(catalog, values.categoryId);
    const template = category?.template ?? null;
    if (!category) set("categoryId", "CATEGORY_NOT_AVAILABLE");
    else if (!template) set("categoryId", "TEMPLATE_NOT_PUBLISHED");
    else {
      if (values.productId && !catalog.products.some((p) => p.productId === values.productId && p.categoryId === values.categoryId)) set("productId", "PRODUCT_NOT_AVAILABLE");
      if (values.quantityUnit && !allowedUnits(catalog, template, "quantity").some((u) => u.code === values.quantityUnit)) set("quantityUnit", "UNIT_NOT_APPROVED");
      if (values.priceUnit && !allowedUnits(catalog, template, "price").some((u) => u.code === values.priceUnit)) set("priceUnit", "UNIT_NOT_APPROVED");
      if (values.packagingCode && !allowedPackaging(catalog, template).some((p) => p.code === values.packagingCode)) set("packagingCode", "PACKAGING_NOT_APPROVED");
      if (Object.keys(attributeProblems(organizerAttributes(template), values.specifications, true).problems).length > 0) set("specifications", "SPECIFICATION_INCOMPLETE");
    }
    if (values.deliveryScope && values.deliveryBasisCode && !catalog.deliveryBases.some((b) => b.code === values.deliveryBasisCode && b.scope === values.deliveryScope)) {
      set("deliveryBasisCode", "DELIVERY_BASIS_NOT_AVAILABLE");
    }
  }
  return problems;
}

/**
 * Problems the form shows as soon as the value is typed and never stores (Decision D-235): a quantity
 * that is not an exact multiple of the quantity step. Other problems wait until their stage was tried,
 * because an unfinished draft may be stored with them.
 */
export const IMMEDIATE_PROBLEMS: readonly string[] = ["NOT_A_MULTIPLE_OF_QUANTITY_STEP"];

/** Fields whose problem keeps the draft from being stored, in form order. */
export function blockingFields(problems: Problems): FieldName[] {
  return STEPS.flatMap((step) => step.fields as readonly FieldName[]).filter((field) => IMMEDIATE_PROBLEMS.includes(problems[field] ?? ""));
}

export function stepOf(field: string): number {
  const index = STEPS.findIndex((step) => (step.fields as readonly string[]).includes(field));
  return index === -1 ? STEPS.length - 1 : index;
}

/** Problems that belong to one stage. */
export function stepProblems(problems: Problems, step: number): Problems {
  const out: Problems = {};
  for (const field of STEPS[step].fields) if (problems[field]) out[field] = problems[field];
  return out;
}

/** Where to reopen a saved draft: its first stage that still has a problem, else the review. */
export function resumeStep(values: FormValues, catalog: Catalog | null = null): number {
  const problems = draftProblems(values, catalog);
  const index = STEPS.findIndex((_, i) => Object.keys(stepProblems(problems, i)).length > 0);
  return index === -1 ? STEPS.length - 1 : index;
}

/** A draft can be stored once the two values the server always needs are present and valid. */
export function canStore(values: FormValues): boolean {
  const cap = parseDecimal(values.quantityCap.trim());
  return cap !== null && compareDecimal(cap, "0") > 0 && /^[A-Za-z]{3}$/.test(values.transactionCurrency.trim());
}
