import type { PoolClient } from "pg";
import { checkValues, type AttributeDefinition, type Problem } from "../catalog/attributes";
import { publishedTemplate, type Template } from "../catalog/catalog";
import { query } from "../infra/db";
import { badRequest, unprocessable } from "../infra/errors";
import type {
  OpportunityDocumentRequirement, OpportunityRow, SnapshotAttribute, SpecificationSnapshot,
} from "./model";

/**
 * Product, specification, delivery and commercial terms of an opportunity (Decisions D-146,
 * D-147). A draft may be saved incomplete and against catalog entries that later change;
 * everything is checked in full, and bound to one template version, at submission.
 */

type Label = { labelFa: string; labelEn: string };

function invalid(field: string, message: string): never {
  throw badRequest("VALIDATION_FAILED", message, { field });
}

/** `specifications` and `documentRequirements` of a draft request, as JSONB column values. */
export function parseTermDocuments(input: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  if (input.specifications !== undefined) {
    const value = input.specifications;
    if (value === null || typeof value !== "object" || Array.isArray(value)) invalid("specifications", "Must be an object of attribute values");
    if (Object.keys(value as object).length > 100 || JSON.stringify(value).length > 60000) invalid("specifications", "Too large");
    out.specification_values = JSON.stringify(value);
  }
  if (input.documentRequirements !== undefined) {
    const value = input.documentRequirements;
    if (!Array.isArray(value) || value.length > 20) invalid("documentRequirements", "At most 20 document requirements");
    const seen = new Set<string>();
    const parsed: OpportunityDocumentRequirement[] = value.map((item, i) => {
      const raw = (item ?? {}) as Record<string, unknown>;
      const at = (name: string) => `documentRequirements[${i}].${name}`;
      if (typeof raw.key !== "string" || !/^[a-z][a-z0-9_]{0,59}$/.test(raw.key)) invalid(at("key"), "Must be a lower-case identifier");
      if (seen.has(raw.key as string)) invalid(at("key"), "Keys must be unique");
      seen.add(raw.key as string);
      const label = (name: string) => {
        const v = raw[name];
        if (typeof v !== "string" || !v.trim() || v.trim().length > 150) invalid(at(name), "A label of 1..150 characters is required");
        return (v as string).trim();
      };
      if (raw.party !== "organizer" && raw.party !== "participant") invalid(at("party"), "Must be organizer or participant");
      return {
        key: raw.key as string, labelFa: label("labelFa"), labelEn: label("labelEn"),
        party: raw.party as "organizer" | "participant", required: raw.required === true,
      };
    });
    out.document_requirements = JSON.stringify(parsed);
  }
  return out;
}

type Reference = { active: boolean } & Label;

async function category(db: PoolClient, id: string) {
  return (await query<Reference & { category_id: string; code: string }>(
    "SELECT category_id, code, label_fa AS \"labelFa\", label_en AS \"labelEn\", active FROM catalog_category WHERE category_id = $1",
    [id],
    db,
  ))[0] ?? null;
}

async function product(db: PoolClient, id: string) {
  return (await query<{
    product_id: string; category_id: string; name_fa: string; name_en: string; grade: string | null;
    standard_reference: string | null; active: boolean;
  }>(
    "SELECT product_id, category_id, name_fa, name_en, grade, standard_reference, active FROM catalog_product WHERE product_id = $1",
    [id],
    db,
  ))[0] ?? null;
}

async function listEntry(db: PoolClient, table: string, key: string, extra: string | null, code: string) {
  return (await query<Reference & { code: string; extra: string | null }>(
    `SELECT ${key} AS code, ${extra ?? "NULL::text"} AS extra, label_fa AS "labelFa", label_en AS "labelEn", active
       FROM ${table} WHERE ${key} = $1`,
    [code],
    db,
  ))[0] ?? null;
}
const unit = (db: PoolClient, code: string) => listEntry(db, "catalog_unit", "unit_code", "kind", code);
const packaging = (db: PoolClient, code: string) => listEntry(db, "catalog_packaging", "packaging_code", null, code);
const basis = (db: PoolClient, code: string) => listEntry(db, "catalog_delivery_basis", "basis_code", "scope", code);

/**
 * Checks the catalog references a draft save changes, and completes the change: choosing
 * another category clears the product and the specification values of the previous one,
 * because they belong to that category's template.
 *
 * Only what the request touches is checked, so a draft whose catalog entries were retired
 * in the meantime can still be opened and saved; submission reports those in full.
 */
export async function applyTermChanges(
  db: PoolClient, before: OpportunityRow | null, columns: Record<string, unknown>,
): Promise<void> {
  const refuse = (field: string, code: string, message: string): never => {
    throw unprocessable(code, message, { field });
  };
  const categoryChanged = columns.category_id !== undefined && columns.category_id !== (before?.category_id ?? null);
  if (categoryChanged) {
    if (columns.category_id !== null) {
      const found = await category(db, columns.category_id as string);
      if (!found || !found.active) refuse("categoryId", "CATEGORY_NOT_AVAILABLE", "This category is not available");
    }
    if (before) {
      if (columns.product_id === undefined) columns.product_id = null;
      if (columns.specification_values === undefined) columns.specification_values = "{}";
    }
  }
  const categoryId = (columns.category_id !== undefined ? columns.category_id : before?.category_id ?? null) as string | null;

  if (columns.product_id !== undefined && columns.product_id !== null) {
    const found = await product(db, columns.product_id as string);
    if (!found || !found.active || found.category_id !== categoryId) {
      refuse("productId", "PRODUCT_NOT_AVAILABLE", "This product is not available in the chosen category");
    }
  }
  if (columns.packaging_code !== undefined && columns.packaging_code !== null) {
    const found = await packaging(db, columns.packaging_code as string);
    if (!found || !found.active) refuse("packagingCode", "PACKAGING_NOT_APPROVED", "This packaging type is not available");
  }
  if (columns.delivery_basis_code !== undefined && columns.delivery_basis_code !== null) {
    const scope = (columns.delivery_scope !== undefined ? columns.delivery_scope : before?.delivery_scope ?? null) as string | null;
    const found = await basis(db, columns.delivery_basis_code as string);
    if (!found || !found.active || found.extra !== scope) {
      refuse("deliveryBasisCode", "DELIVERY_BASIS_NOT_AVAILABLE", "This delivery basis is not available for the chosen scope");
    }
  }
  // A new scope makes a basis of the other scope meaningless.
  if (columns.delivery_scope !== undefined && columns.delivery_basis_code === undefined && before?.delivery_basis_code
      && columns.delivery_scope !== before.delivery_scope) {
    columns.delivery_basis_code = null;
  }

  if (columns.specification_values !== undefined && columns.specification_values !== "{}") {
    const template = categoryId ? await publishedTemplate(db, categoryId) : null;
    if (!template) refuse("specifications", "TEMPLATE_NOT_PUBLISHED", "This category has no published specification template");
    const checked = checkValues(template!.attributes, JSON.parse(columns.specification_values as string), {
      applicability: "organizer_specification", complete: false, prefix: "specifications",
    });
    if (checked.problems.length > 0) {
      throw unprocessable("SPECIFICATION_INVALID", "Some specification values are not valid", { problems: checked.problems });
    }
    columns.specification_values = JSON.stringify(checked.values);
  }
}

const snapshotAttribute = (definition: AttributeDefinition, value?: unknown): SnapshotAttribute => ({
  key: definition.key, dataType: definition.dataType, labelFa: definition.labelFa, labelEn: definition.labelEn,
  unitLabel: definition.unitLabel, helpFa: definition.helpFa, helpEn: definition.helpEn, required: definition.required,
  minValue: definition.minValue, maxValue: definition.maxValue, maxLength: definition.maxLength,
  options: definition.options, visibility: definition.visibility, ...(value === undefined ? {} : { value }),
});

async function categoryPath(db: PoolClient, categoryId: string): Promise<Label[]> {
  const rows = await query<Label & { depth: number }>(
    `WITH RECURSIVE up AS (
       SELECT category_id, parent_category_id, label_fa, label_en, 1 AS depth FROM catalog_category WHERE category_id = $1
       UNION ALL
       SELECT c.category_id, c.parent_category_id, c.label_fa, c.label_en, up.depth + 1
         FROM catalog_category c JOIN up ON c.category_id = up.parent_category_id WHERE up.depth < 20)
     SELECT label_fa AS "labelFa", label_en AS "labelEn", depth FROM up ORDER BY depth DESC`,
    [categoryId],
    db,
  );
  return rows.map(({ labelFa, labelEn }) => ({ labelFa, labelEn }));
}

export type Binding = { problems: Problem[]; template: Template | null; snapshot: SpecificationSnapshot | null };

/**
 * Checks the product, specification and delivery terms in full against the catalog as it
 * is now, and builds the snapshot bound at submission (Decision D-146).
 *
 * A category is needed because the template version is bound through it. Delivery and
 * commercial terms are informational (D-147): none is mandatory, and none restricts offers.
 */
export async function bindSpecification(db: PoolClient, row: OpportunityRow): Promise<Binding> {
  const problems: Problem[] = [];
  const none: Binding = { problems, template: null, snapshot: null };
  if (!row.category_id) {
    problems.push({ field: "categoryId", code: "REQUIRED" });
    return none;
  }
  const foundCategory = await category(db, row.category_id);
  if (!foundCategory || !foundCategory.active) {
    problems.push({ field: "categoryId", code: "CATEGORY_NOT_AVAILABLE" });
    return none;
  }
  const template = await publishedTemplate(db, row.category_id);
  if (!template) {
    problems.push({ field: "categoryId", code: "TEMPLATE_NOT_PUBLISHED" });
    return none;
  }

  const foundProduct = row.product_id ? await product(db, row.product_id) : null;
  if (row.product_id && (!foundProduct || !foundProduct.active || foundProduct.category_id !== row.category_id)) {
    problems.push({ field: "productId", code: "PRODUCT_NOT_AVAILABLE" });
  }

  // An empty list on the template means every active unit or packaging type of the catalog.
  const approved = (list: string[], code: string) => list.length === 0 || list.includes(code);
  const quantityUnit = row.quantity_unit ? await unit(db, row.quantity_unit) : null;
  if (row.quantity_unit && (!quantityUnit || !quantityUnit.active || quantityUnit.extra !== "quantity" || !approved(template.quantityUnits, row.quantity_unit))) {
    problems.push({ field: "quantityUnit", code: "UNIT_NOT_APPROVED" });
  }
  const priceUnit = row.price_unit ? await unit(db, row.price_unit) : null;
  if (row.price_unit && (!priceUnit || !priceUnit.active || priceUnit.extra !== "price" || !approved(template.priceUnits, row.price_unit))) {
    problems.push({ field: "priceUnit", code: "UNIT_NOT_APPROVED" });
  }
  const foundPackaging = row.packaging_code ? await packaging(db, row.packaging_code) : null;
  if (row.packaging_code && (!foundPackaging || !foundPackaging.active || !approved(template.packagingCodes, row.packaging_code))) {
    problems.push({ field: "packagingCode", code: "PACKAGING_NOT_APPROVED" });
  }
  const foundBasis = row.delivery_basis_code ? await basis(db, row.delivery_basis_code) : null;
  if (row.delivery_basis_code && (!foundBasis || !foundBasis.active || foundBasis.extra !== row.delivery_scope)) {
    problems.push({ field: "deliveryBasisCode", code: "DELIVERY_BASIS_NOT_AVAILABLE" });
  }

  const checked = checkValues(template.attributes, row.specification_values ?? {}, {
    applicability: "organizer_specification", complete: true, prefix: "specifications",
  });
  problems.push(...checked.problems);

  const templateKeys = new Set(template.documentRequirements.map((d) => d.key));
  for (const own of row.document_requirements ?? []) {
    if (templateKeys.has(own.key)) problems.push({ field: `documentRequirements.${own.key}`, code: "DUPLICATE_REQUIREMENT" });
  }
  if (problems.length > 0) return { problems, template, snapshot: null };

  const entry = (found: (Label & { code: string }) | null) =>
    found ? { code: found.code, labelFa: found.labelFa, labelEn: found.labelEn } : null;
  const snapshot: SpecificationSnapshot = {
    templateVersionId: template.templateVersionId,
    templateVersionNo: template.versionNo,
    category: {
      categoryId: foundCategory.category_id, code: foundCategory.code, labelFa: foundCategory.labelFa,
      labelEn: foundCategory.labelEn, path: await categoryPath(db, row.category_id),
    },
    product: foundProduct
      ? {
          productId: foundProduct.product_id, nameFa: foundProduct.name_fa, nameEn: foundProduct.name_en,
          grade: foundProduct.grade, standardReference: foundProduct.standard_reference,
        }
      : null,
    packaging: entry(foundPackaging),
    deliveryBasis: foundBasis ? { ...entry(foundBasis)!, scope: foundBasis.extra! } : null,
    quantityUnit: entry(quantityUnit),
    priceUnit: entry(priceUnit),
    attributes: template.attributes
      .filter((a) => a.applicability === "organizer_specification" && checked.values[a.key] !== undefined)
      .map((a) => snapshotAttribute(a, checked.values[a.key])),
    participantRequirements: template.attributes
      .filter((a) => a.applicability === "participant_requirement")
      .map((a) => snapshotAttribute(a)),
    documentRequirements: [
      ...template.documentRequirements.map((d) => ({
        key: d.key, labelFa: d.labelFa, labelEn: d.labelEn, helpFa: d.helpFa, helpEn: d.helpEn, party: d.party,
        required: d.required, source: "template" as const,
      })),
      ...(row.document_requirements ?? []).map((d) => ({ ...d, helpFa: null, helpEn: null, source: "opportunity" as const })),
    ],
  };
  return { problems, template, snapshot };
}
