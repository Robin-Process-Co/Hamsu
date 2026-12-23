import { compareDecimal, formatDecimal, parseDecimal } from "./decimal";
import { calendarFor, instantToParts, partsToInstant } from "./calendar";
import type {
  Catalog, CatalogCategory, CatalogEntry, CatalogTemplate, Labelled, MarketDocument, OpportunityDocumentRequirement,
  SpecificationAttribute,
} from "./types";

/**
 * Helpers for the Admin-managed product catalog and typed specifications (Decision D-146).
 * The server decides what is valid; these only let a stage explain itself before a round trip.
 */

export function labelOf(item: Labelled | null | undefined, locale: string): string {
  if (!item) return "";
  return locale === "fa" ? item.labelFa : item.labelEn;
}

export const productName = (product: { nameFa: string; nameEn: string; grade: string | null }, locale: string) =>
  `${locale === "fa" ? product.nameFa : product.nameEn}${product.grade ? ` · ${product.grade}` : ""}`;

export function findCategory(catalog: Catalog | null, categoryId: string): CatalogCategory | null {
  return catalog?.categories.find((c) => c.categoryId === categoryId) ?? null;
}

/** Categories in tree order, each with its depth, so a plain select can show the hierarchy. */
export function categoryTree(catalog: Catalog): Array<{ category: CatalogCategory; depth: number }> {
  const out: Array<{ category: CatalogCategory; depth: number }> = [];
  const ids = new Set(catalog.categories.map((c) => c.categoryId));
  const walk = (parent: string | null, depth: number) => {
    for (const category of catalog.categories) {
      const isRoot = category.parentCategoryId === null || !ids.has(category.parentCategoryId);
      if (parent === null ? isRoot : category.parentCategoryId === parent) {
        out.push({ category, depth });
        if (depth < 5) walk(category.categoryId, depth + 1);
      }
    }
  };
  walk(null, 0);
  return out;
}

/** Units of one kind that the template approves; an empty template list means every active unit. */
export function allowedUnits(catalog: Catalog, template: CatalogTemplate | null, kind: "quantity" | "price"): CatalogEntry[] {
  const listed = kind === "quantity" ? template?.quantityUnits : template?.priceUnits;
  return catalog.units.filter((u) => u.kind === kind && (!listed || listed.length === 0 || listed.includes(u.code)));
}

export function allowedPackaging(catalog: Catalog, template: CatalogTemplate | null): CatalogEntry[] {
  const listed = template?.packagingCodes;
  return catalog.packaging.filter((p) => !listed || listed.length === 0 || listed.includes(p.code));
}

export const organizerAttributes = (template: CatalogTemplate | null): SpecificationAttribute[] =>
  (template?.attributes ?? []).filter((a) => a.applicability !== "participant_requirement");

export function isEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") {
    const range = value as { min?: unknown; max?: unknown };
    return (range.min ?? "") === "" && (range.max ?? "") === "";
  }
  return false;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Turns one typed value into what the API stores, or reports why it cannot be.
 * Codes are the server's own (`attributes.ts`).
 */
export function normalizeAttributeValue(attribute: SpecificationAttribute, raw: unknown): { value?: unknown; code?: string } {
  if (isEmptyValue(raw)) return {};
  const bounds = (value: string) => {
    if (attribute.minValue !== null && compareDecimal(value, attribute.minValue) < 0) return "BELOW_MINIMUM";
    if (attribute.maxValue !== null && compareDecimal(value, attribute.maxValue) > 0) return "ABOVE_MAXIMUM";
    return null;
  };
  switch (attribute.dataType) {
    case "short_text":
    case "long_text": {
      const text = String(raw).trim();
      const limit = attribute.maxLength ?? (attribute.dataType === "short_text" ? 200 : 4000);
      return text.length > limit ? { code: "TOO_LONG" } : { value: text };
    }
    case "integer":
    case "decimal": {
      const parsed = parseDecimal(String(raw).trim());
      if (parsed === null || (attribute.dataType === "integer" && parsed.includes("."))) return { code: "INVALID" };
      const code = bounds(parsed);
      return code ? { code } : { value: parsed };
    }
    case "numeric_range": {
      const range = raw as { min?: unknown; max?: unknown };
      const min = parseDecimal(String(range.min ?? "").trim());
      const max = parseDecimal(String(range.max ?? "").trim());
      if (min === null || max === null || compareDecimal(min, max) > 0) return { code: "INVALID" };
      const code = bounds(min) ?? bounds(max);
      return code ? { code } : { value: { min, max } };
    }
    case "single_select":
      return attribute.options?.some((o) => o.value === raw) ? { value: raw } : { code: "NOT_AN_OPTION" };
    case "multi_select":
      return Array.isArray(raw) && raw.every((v) => attribute.options?.some((o) => o.value === v)) ? { value: raw } : { code: "NOT_AN_OPTION" };
    case "boolean":
      return typeof raw === "boolean" ? { value: raw } : { code: "INVALID" };
    case "date":
      return typeof raw === "string" && DATE.test(raw) ? { value: raw } : { code: "INVALID" };
    case "document_reference":
      return typeof raw === "string" && raw ? { value: raw } : { code: "INVALID" };
  }
}

export type ValueProblems = Record<string, string>;

/** Checks typed values against their definitions; `complete` also reports required gaps. */
export function attributeProblems(
  attributes: SpecificationAttribute[],
  values: Record<string, unknown>,
  complete: boolean,
): { problems: ValueProblems; values: Record<string, unknown> } {
  const problems: ValueProblems = {};
  const out: Record<string, unknown> = {};
  for (const attribute of attributes) {
    const raw = values[attribute.key];
    if (isEmptyValue(raw)) {
      if (complete && attribute.required) problems[attribute.key] = "REQUIRED";
      continue;
    }
    const checked = normalizeAttributeValue(attribute, raw);
    if (checked.code) problems[attribute.key] = checked.code;
    // A required yes/no asked of a participant is a confirmation: "no" does not satisfy it.
    else if (complete && attribute.required && attribute.applicability === "participant_requirement" && checked.value === false) {
      problems[attribute.key] = "REQUIRED";
    } else out[attribute.key] = checked.value;
  }
  return { problems, values: out };
}

/** A calendar date (`YYYY-MM-DD`) in the page's calendar: Jalali on Persian pages. */
export function formatDay(iso: string | null | undefined, locale: string): string {
  if (!iso || !DATE.test(iso)) return "";
  const [year, month, day] = iso.split("-").map(Number);
  // Noon platform time names the same calendar day in both calendars.
  const instant = partsToInstant({ year, month, day, hour: 12, minute: 0 }, "gregorian");
  const parts = instantToParts(instant, calendarFor(locale));
  if (!parts) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  const text = `${parts.year}/${pad(parts.month)}/${pad(parts.day)}`;
  return locale === "fa" ? text.replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]) : text;
}

/** A bound attribute value as display text; an unset value is an empty string. */
export function specificationText(attribute: SpecificationAttribute, locale: string, yes: string, no: string, to: string): string {
  const value = attribute.value;
  if (isEmptyValue(value)) return "";
  const option = (v: unknown) => labelOf(attribute.options?.find((o) => o.value === v), locale) || String(v);
  if (Array.isArray(value)) return value.map(option).join(locale === "fa" ? "، " : ", ");
  if (typeof value === "boolean") return value ? yes : no;
  if (typeof value === "object") {
    const range = value as { min?: unknown; max?: unknown };
    return `${formatDecimal(String(range.min ?? ""), locale)} ${to} ${formatDecimal(String(range.max ?? ""), locale)}`;
  }
  if (attribute.dataType === "single_select") return option(value);
  if (attribute.dataType === "date") return formatDay(String(value), locale);
  if (attribute.dataType === "integer" || attribute.dataType === "decimal") return formatDecimal(String(value), locale);
  return String(value);
}

/** Template and opportunity requirements for one party, template first, without duplicates. */
export function requirementsFor(
  template: CatalogTemplate | null,
  own: OpportunityDocumentRequirement[],
  party: "organizer" | "participant",
): OpportunityDocumentRequirement[] {
  const fromTemplate = (template?.documentRequirements ?? []).filter((d) => d.party === party);
  const keys = new Set(fromTemplate.map((d) => d.key));
  return [...fromTemplate, ...own.filter((d) => d.party === party && !keys.has(d.key))];
}

/** Why the attached documents do not yet allow submission: a missing required one, or one not yet clean. */
export function documentGaps(required: OpportunityDocumentRequirement[], documents: MarketDocument[]): { missing: string[]; unclean: number } {
  const attached = documents.filter((d) => d.kind === "opportunity");
  return {
    missing: required.filter((r) => r.required && !attached.some((d) => d.requirementKey === r.key && d.scanStatus === "clean")).map((r) => r.key),
    unclean: attached.filter((d) => d.scanStatus !== "clean").length,
  };
}

const ACCEPTED: Record<string, string> = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png" };
export const ACCEPT_ATTRIBUTE = ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png";

/** The content type the server will accept for this file name, or null for another type. */
export function uploadContentType(filename: string): string | null {
  const extension = filename.includes(".") ? filename.slice(filename.lastIndexOf(".") + 1).toLowerCase() : "";
  return ACCEPTED[extension] ?? null;
}

export function formatBytes(size: number, locale: string): string {
  const [value, unit] = size >= 1048576 ? [(size / 1048576).toFixed(1), "MB"] : size >= 1024 ? [String(Math.round(size / 1024)), "KB"] : [String(size), "B"];
  return `${formatDecimal(value, locale)} ${unit}`;
}
