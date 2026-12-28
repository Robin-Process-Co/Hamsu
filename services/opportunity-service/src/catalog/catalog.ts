import { randomUUID } from "crypto";
import type { PoolClient } from "pg";
import { getPool, query, withTransaction, type Db } from "../infra/db";
import { badRequest, conflict, forbidden, notFound } from "../infra/errors";
import { parseDefinition, type AttributeDefinition } from "./attributes";
import { identityKey, sameProduct, type ProductIdentity } from "./product-identity";

/**
 * Admin-managed product catalog (Decision D-146): reference lists, hierarchical categories,
 * products and versioned category templates. Every change is written to `catalog_audit`
 * in the same transaction. A published template version never changes; the next edit is a
 * new draft version.
 */

export type Operator = { id: string; correlationId: string | null };
type Input = Record<string, unknown>;

const fail = (field: string, message: string): never => {
  throw badRequest("VALIDATION_FAILED", message, { field });
};

function str(input: Input, field: string, max: number, required = true): string | null {
  const value = input[field];
  if (value === undefined || value === null || value === "") {
    if (required) fail(field, "Required");
    return null;
  }
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) fail(field, `Must be 1..${max} characters`);
  return (value as string).trim();
}
const bool = (input: Input, field: string, fallback: boolean) => {
  if (input[field] === undefined) return fallback;
  if (typeof input[field] !== "boolean") fail(field, "Must be true or false");
  return input[field] as boolean;
};
const int = (input: Input, field: string, fallback: number) => {
  const value = input[field];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 100000) fail(field, "Must be a whole number");
  return value as number;
};
const uuidOrNull = (input: Input, field: string) => {
  const value = input[field];
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !/^[0-9a-f-]{36}$/i.test(value)) fail(field, "Must be an identifier");
  return (value as string).toLowerCase();
};

function version(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
  if (!/^\d{1,18}$/.test(raw)) throw badRequest("ROW_VERSION_REQUIRED", "rowVersion of the record being changed is required");
  return raw;
}

async function audit(
  db: PoolClient, operator: Operator, entityType: string, entityId: string, action: string, before: unknown, after: unknown,
): Promise<void> {
  await query(
    `INSERT INTO catalog_audit (audit_id, entity_type, entity_id, action, operator_id, correlation_id, before_value, after_value)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb)`,
    [randomUUID(), entityType, entityId, action, operator.id, operator.correlationId, JSON.stringify(before ?? null), JSON.stringify(after ?? null)],
    db,
  );
}

const stale = () => conflict("VERSION_CONFLICT", "The record was changed by someone else; reload it");
const duplicate = (err: { code?: string }, message: string) => {
  if (err.code === "23505") throw conflict("ALREADY_EXISTS", message);
  throw err;
};

// ----------------------------------------------------------------------------- reference lists

const LISTS = {
  units: { table: "catalog_unit", key: "unit_code", pattern: /^[A-Za-z0-9][A-Za-z0-9/._%-]{0,29}$/, extra: "kind", values: ["quantity", "price"] },
  packaging: { table: "catalog_packaging", key: "packaging_code", pattern: /^[a-z0-9][a-z0-9_-]{0,39}$/, extra: null, values: [] },
  "delivery-bases": { table: "catalog_delivery_basis", key: "basis_code", pattern: /^[a-z0-9][a-z0-9_-]{0,39}$/, extra: "scope", values: ["domestic", "international"] },
} as const;
export type ListName = keyof typeof LISTS;
export const isListName = (name: string): name is ListName => name in LISTS;

type ListRow = { code: string; extra: string | null; label_fa: string; label_en: string; active: boolean; row_version: string };
const listView = (list: ListName, row: ListRow) => ({
  code: row.code,
  ...(LISTS[list].extra ? { [LISTS[list].extra as string]: row.extra } : {}),
  labelFa: row.label_fa, labelEn: row.label_en, active: row.active, rowVersion: row.row_version,
});

async function listRows(db: Db, list: ListName, activeOnly: boolean, code?: string, lock = false): Promise<ListRow[]> {
  const spec = LISTS[list];
  return query<ListRow>(
    `SELECT ${spec.key} AS code, ${spec.extra ?? "NULL::text"} AS extra, label_fa, label_en, active, row_version::text
       FROM ${spec.table} WHERE ($1::boolean IS FALSE OR active) AND ($2::text IS NULL OR ${spec.key} = $2)
      ORDER BY ${spec.extra ? `${spec.extra}, ` : ""}${spec.key}${lock ? " FOR UPDATE" : ""}`,
    [activeOnly, code ?? null],
    db,
  );
}

export async function readList(list: ListName, activeOnly = false) {
  return (await listRows(getPool(), list, activeOnly)).map((row) => listView(list, row));
}

export async function createListEntry(operator: Operator, list: ListName, input: Input) {
  const spec = LISTS[list];
  const code = str(input, "code", 40)!;
  if (!spec.pattern.test(code)) fail("code", "Not a valid code");
  const extra = spec.extra ? str(input, spec.extra, 20)! : null;
  if (spec.extra && !(spec.values as readonly string[]).includes(extra!)) fail(spec.extra, "Not a valid value");
  const labelFa = str(input, "labelFa", 100)!;
  const labelEn = str(input, "labelEn", 100)!;
  return withTransaction(async (db) => {
    await query(
      `INSERT INTO ${spec.table} (${spec.key}${spec.extra ? `, ${spec.extra}` : ""}, label_fa, label_en)
       VALUES ($1${spec.extra ? ", $4" : ""}, $2, $3)`,
      spec.extra ? [code, labelFa, labelEn, extra] : [code, labelFa, labelEn],
      db,
    ).catch((err) => duplicate(err, "This code already exists"));
    const row = (await listRows(db, list, false, code))[0];
    await audit(db, operator, list, code, "created", null, listView(list, row));
    return listView(list, row);
  });
}

/** Labels and the active flag can change; the code and its kind or scope never do. */
export async function updateListEntry(operator: Operator, list: ListName, code: string, input: Input) {
  const spec = LISTS[list];
  const expected = version(input.rowVersion);
  return withTransaction(async (db) => {
    const before = (await listRows(db, list, false, code, true))[0];
    if (!before) throw notFound("Entry not found");
    if (before.row_version !== expected) throw stale();
    const labelFa = input.labelFa === undefined ? before.label_fa : str(input, "labelFa", 100)!;
    const labelEn = input.labelEn === undefined ? before.label_en : str(input, "labelEn", 100)!;
    const active = bool(input, "active", before.active);
    await query(
      `UPDATE ${spec.table} SET label_fa = $2, label_en = $3, active = $4, row_version = row_version + 1,
              updated_at = clock_timestamp() WHERE ${spec.key} = $1`,
      [code, labelFa, labelEn, active],
      db,
    );
    const after = (await listRows(db, list, false, code))[0];
    await audit(db, operator, list, code, "updated", listView(list, before), listView(list, after));
    return listView(list, after);
  });
}

// ----------------------------------------------------------------------------- categories

type CategoryRow = {
  category_id: string; parent_category_id: string | null; code: string; label_fa: string; label_en: string;
  description_fa: string | null; description_en: string | null; display_order: number; active: boolean; row_version: string;
};
const CATEGORY_COLUMNS = `category_id, parent_category_id, code, label_fa, label_en, description_fa, description_en,
  display_order, active, row_version::text`;
const categoryView = (row: CategoryRow) => ({
  categoryId: row.category_id, parentCategoryId: row.parent_category_id, code: row.code, labelFa: row.label_fa,
  labelEn: row.label_en, descriptionFa: row.description_fa, descriptionEn: row.description_en,
  displayOrder: row.display_order, active: row.active, rowVersion: row.row_version,
});

async function requireParent(db: Db, parentId: string | null, selfId: string | null): Promise<void> {
  if (!parentId) return;
  // Walk up from the proposed parent: reaching the category itself would close a loop.
  const chain = await query<{ category_id: string }>(
    `WITH RECURSIVE up AS (
       SELECT category_id, parent_category_id, 1 AS depth FROM catalog_category WHERE category_id = $1
       UNION ALL
       SELECT c.category_id, c.parent_category_id, up.depth + 1 FROM catalog_category c JOIN up ON c.category_id = up.parent_category_id
        WHERE up.depth < 20)
     SELECT category_id FROM up`,
    [parentId],
    db,
  );
  if (chain.length === 0) fail("parentCategoryId", "The parent category does not exist");
  if (selfId && chain.some((c) => c.category_id === selfId)) fail("parentCategoryId", "A category cannot be placed under itself");
}

export async function createCategory(operator: Operator, input: Input) {
  const code = str(input, "code", 60)!;
  if (!/^[a-z0-9][a-z0-9_-]{0,59}$/.test(code)) fail("code", "Not a valid code");
  const parent = uuidOrNull(input, "parentCategoryId");
  const id = randomUUID();
  return withTransaction(async (db) => {
    await requireParent(db, parent, null);
    const rows = await query<CategoryRow>(
      `INSERT INTO catalog_category (category_id, parent_category_id, code, label_fa, label_en, description_fa, description_en, display_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING ${CATEGORY_COLUMNS}`,
      [id, parent, code, str(input, "labelFa", 150), str(input, "labelEn", 150), str(input, "descriptionFa", 2000, false),
        str(input, "descriptionEn", 2000, false), int(input, "displayOrder", 0)],
      db,
    ).catch((err) => duplicate(err, "A category with this code already exists"));
    await audit(db, operator, "category", id, "created", null, categoryView(rows![0]));
    return categoryView(rows![0]);
  });
}

export async function updateCategory(operator: Operator, id: string, input: Input) {
  const expected = version(input.rowVersion);
  return withTransaction(async (db) => {
    const before = (await query<CategoryRow>(`SELECT ${CATEGORY_COLUMNS} FROM catalog_category WHERE category_id = $1 FOR UPDATE`, [id], db))[0];
    if (!before) throw notFound("Category not found");
    if (before.row_version !== expected) throw stale();
    const parent = input.parentCategoryId === undefined ? before.parent_category_id : uuidOrNull(input, "parentCategoryId");
    await requireParent(db, parent, id);
    const pick = (field: string, column: keyof CategoryRow, max: number, required: boolean) =>
      input[field] === undefined ? before[column] : str(input, field, max, required);
    const rows = await query<CategoryRow>(
      `UPDATE catalog_category SET parent_category_id = $2, label_fa = $3, label_en = $4, description_fa = $5,
              description_en = $6, display_order = $7, active = $8, row_version = row_version + 1, updated_at = clock_timestamp()
        WHERE category_id = $1 RETURNING ${CATEGORY_COLUMNS}`,
      [id, parent, pick("labelFa", "label_fa", 150, true), pick("labelEn", "label_en", 150, true),
        pick("descriptionFa", "description_fa", 2000, false), pick("descriptionEn", "description_en", 2000, false),
        int(input, "displayOrder", before.display_order), bool(input, "active", before.active)],
      db,
    );
    await audit(db, operator, "category", id, "updated", categoryView(before), categoryView(rows[0]));
    return categoryView(rows[0]);
  });
}

// ----------------------------------------------------------------------------- products

type ProductRow = {
  product_id: string; category_id: string; name_fa: string; name_en: string; grade: string | null;
  description_fa: string | null; description_en: string | null; standard_reference: string | null; active: boolean; row_version: string;
};
const PRODUCT_COLUMNS = `product_id, category_id, name_fa, name_en, grade, description_fa, description_en,
  standard_reference, active, row_version::text`;
const productView = (row: ProductRow) => ({
  productId: row.product_id, categoryId: row.category_id, nameFa: row.name_fa, nameEn: row.name_en, grade: row.grade,
  descriptionFa: row.description_fa, descriptionEn: row.description_en, standardReference: row.standard_reference,
  active: row.active, rowVersion: row.row_version,
});

const identityOf = (row: Pick<ProductRow, "name_fa" | "name_en" | "grade" | "standard_reference">): ProductIdentity => ({
  nameFa: row.name_fa, nameEn: row.name_en, grade: row.grade, standardReference: row.standard_reference,
});

/**
 * D-234, TD-024: refuses a product that already exists in its category. Inactive products count.
 * The caller holds the category row lock, so two requests for the same product (a repeated
 * click, a retry, two operators) are checked one after the other and only the first succeeds.
 */
async function refuseDuplicateProduct(db: Db, categoryId: string, candidate: ProductIdentity, exceptProductId: string | null): Promise<void> {
  const others = await query<ProductRow>(
    `SELECT ${PRODUCT_COLUMNS} FROM catalog_product WHERE category_id = $1 AND ($2::uuid IS NULL OR product_id <> $2::uuid) ORDER BY created_at, product_id`,
    [categoryId, exceptProductId], db,
  );
  const existing = others.find((row) => sameProduct(identityOf(row), candidate));
  if (existing) {
    throw conflict("PRODUCT_ALREADY_EXISTS", "A product with this name, grade and standard reference already exists in this category", {
      productId: existing.product_id, active: existing.active,
    });
  }
}

export async function createProduct(operator: Operator, input: Input) {
  const categoryId = uuidOrNull(input, "categoryId") ?? fail("categoryId", "Required");
  const id = randomUUID();
  return withTransaction(async (db) => {
    // The category row is locked for the whole creation: it is the lock of the duplicate check.
    if ((await query("SELECT 1 FROM catalog_category WHERE category_id = $1 FOR UPDATE", [categoryId], db)).length === 0) fail("categoryId", "The category does not exist");
    const values = [str(input, "nameFa", 150), str(input, "nameEn", 150), str(input, "grade", 100, false),
      str(input, "descriptionFa", 2000, false), str(input, "descriptionEn", 2000, false), str(input, "standardReference", 300, false)];
    await refuseDuplicateProduct(db, categoryId, { nameFa: values[0]!, nameEn: values[1]!, grade: values[2], standardReference: values[5] }, null);
    const rows = await query<ProductRow>(
      `INSERT INTO catalog_product (product_id, category_id, name_fa, name_en, grade, description_fa, description_en, standard_reference)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING ${PRODUCT_COLUMNS}`,
      [id, categoryId, ...values],
      db,
    );
    await audit(db, operator, "product", id, "created", null, productView(rows[0]));
    return productView(rows[0]);
  });
}

export async function updateProduct(operator: Operator, id: string, input: Input) {
  const expected = version(input.rowVersion);
  return withTransaction(async (db) => {
    // Category first, then the product: the same order as a creation, which locks only the category.
    const owner = (await query<{ category_id: string }>("SELECT category_id FROM catalog_product WHERE product_id = $1", [id], db))[0];
    if (!owner) throw notFound("Product not found");
    await query("SELECT 1 FROM catalog_category WHERE category_id = $1 FOR UPDATE", [owner.category_id], db);
    const before = (await query<ProductRow>(`SELECT ${PRODUCT_COLUMNS} FROM catalog_product WHERE product_id = $1 FOR UPDATE`, [id], db))[0];
    if (!before) throw notFound("Product not found");
    if (before.row_version !== expected) throw stale();
    const pick = (field: string, column: keyof ProductRow, max: number, required: boolean) =>
      input[field] === undefined ? before[column] : str(input, field, max, required);
    const next = {
      name_fa: pick("nameFa", "name_fa", 150, true) as string, name_en: pick("nameEn", "name_en", 150, true) as string,
      grade: pick("grade", "grade", 100, false) as string | null, standard_reference: pick("standardReference", "standard_reference", 300, false) as string | null,
    };
    // Only a change of what identifies the product is checked, so a product that already has a twin
    // (from before this rule) can still be corrected in its description or switched off.
    const identifying = (["name_fa", "name_en", "grade", "standard_reference"] as const).some((c) => identityKey(next[c]) !== identityKey(before[c]));
    if (identifying) await refuseDuplicateProduct(db, before.category_id, identityOf(next), id);
    const rows = await query<ProductRow>(
      `UPDATE catalog_product SET name_fa = $2, name_en = $3, grade = $4, description_fa = $5, description_en = $6,
              standard_reference = $7, active = $8, row_version = row_version + 1, updated_at = clock_timestamp()
        WHERE product_id = $1 RETURNING ${PRODUCT_COLUMNS}`,
      [id, next.name_fa, next.name_en, next.grade,
        pick("descriptionFa", "description_fa", 2000, false), pick("descriptionEn", "description_en", 2000, false),
        next.standard_reference, bool(input, "active", before.active)],
      db,
    );
    await audit(db, operator, "product", id, "updated", productView(before), productView(rows[0]));
    return productView(rows[0]);
  });
}

/**
 * Products that are the same product under D-234 and exist more than once: records from before
 * the rule. They are listed for investigation and never changed or removed here (D-234 item 4).
 * A group holds every product linked to another of the group, directly or through a third.
 */
export async function duplicateProducts() {
  const rows = await query<ProductRow>(`SELECT ${PRODUCT_COLUMNS} FROM catalog_product ORDER BY category_id, created_at, product_id`);
  // "The same name in either language" is not transitive, so one product can connect groups that
  // had nothing in common: every group it matches is joined into one.
  let groups: ProductRow[][] = [];
  for (const row of rows) {
    const matches = (g: ProductRow[]) => g[0].category_id === row.category_id && g.some((other) => sameProduct(identityOf(other), identityOf(row)));
    const joined = groups.filter(matches).flat();
    groups = [...groups.filter((g) => !matches(g)), [...joined, row]];
  }
  return groups.filter((g) => g.length > 1).map((g) => ({ categoryId: g[0].category_id, products: g.map(productView) }));
}

// ----------------------------------------------------------------------------- templates

export type DocumentRequirement = {
  key: string; labelFa: string; labelEn: string; helpFa: string | null; helpEn: string | null;
  party: "organizer" | "participant"; required: boolean; displayOrder: number;
};

export type Template = {
  templateVersionId: string; categoryId: string; versionNo: number; status: "draft" | "published" | "retired";
  quantityUnits: string[]; priceUnits: string[]; packagingCodes: string[]; rowVersion: string;
  createdBy: string; createdAt: string; publishedBy: string | null; publishedAt: string | null;
  attributes: AttributeDefinition[]; documentRequirements: DocumentRequirement[];
};

type TemplateRow = {
  template_version_id: string; category_id: string; version_no: number; status: Template["status"];
  quantity_units: string[]; price_units: string[]; packaging_codes: string[]; row_version: string;
  created_by: string; created_at: Date; published_by: string | null; published_at: Date | null;
};
const TEMPLATE_COLUMNS = `template_version_id, category_id, version_no, status, quantity_units, price_units,
  packaging_codes, row_version::text, created_by, created_at, published_by, published_at`;

async function withChildren(db: Db, row: TemplateRow): Promise<Template> {
  const attributes = await query<{
    attribute_key: string; data_type: AttributeDefinition["dataType"]; label_fa: string; label_en: string; help_fa: string | null;
    help_en: string | null; unit_label: string | null; required: boolean; min_value: string | null; max_value: string | null;
    max_length: number | null; options: AttributeDefinition["options"]; display_order: number;
    applicability: AttributeDefinition["applicability"]; visibility: AttributeDefinition["visibility"];
  }>(
    `SELECT attribute_key, data_type, label_fa, label_en, help_fa, help_en, unit_label, required,
            trim_scale(min_value)::text AS min_value, trim_scale(max_value)::text AS max_value, max_length, options,
            display_order, applicability, visibility
       FROM catalog_attribute WHERE template_version_id = $1 ORDER BY display_order, attribute_key`,
    [row.template_version_id],
    db,
  );
  const requirements = await query<{
    requirement_key: string; label_fa: string; label_en: string; help_fa: string | null; help_en: string | null;
    party: DocumentRequirement["party"]; required: boolean; display_order: number;
  }>(
    `SELECT requirement_key, label_fa, label_en, help_fa, help_en, party, required, display_order
       FROM catalog_document_requirement WHERE template_version_id = $1 ORDER BY display_order, requirement_key`,
    [row.template_version_id],
    db,
  );
  return {
    templateVersionId: row.template_version_id, categoryId: row.category_id, versionNo: row.version_no, status: row.status,
    quantityUnits: row.quantity_units, priceUnits: row.price_units, packagingCodes: row.packaging_codes,
    rowVersion: row.row_version, createdBy: row.created_by, createdAt: row.created_at.toISOString(),
    publishedBy: row.published_by, publishedAt: row.published_at ? row.published_at.toISOString() : null,
    attributes: attributes.map((a) => ({
      key: a.attribute_key, dataType: a.data_type, labelFa: a.label_fa, labelEn: a.label_en, helpFa: a.help_fa, helpEn: a.help_en,
      unitLabel: a.unit_label, required: a.required, minValue: a.min_value, maxValue: a.max_value, maxLength: a.max_length,
      options: a.options, displayOrder: a.display_order, applicability: a.applicability, visibility: a.visibility,
    })),
    documentRequirements: requirements.map((r) => ({
      key: r.requirement_key, labelFa: r.label_fa, labelEn: r.label_en, helpFa: r.help_fa, helpEn: r.help_en,
      party: r.party, required: r.required, displayOrder: r.display_order,
    })),
  };
}

export async function loadTemplate(db: Db, templateVersionId: string): Promise<Template | null> {
  const rows = await query<TemplateRow>(`SELECT ${TEMPLATE_COLUMNS} FROM catalog_template_version WHERE template_version_id = $1`, [templateVersionId], db);
  return rows[0] ? withChildren(db, rows[0]) : null;
}

/** The version new submissions are bound to. `null` when the category has no published template. */
export async function publishedTemplate(db: Db, categoryId: string): Promise<Template | null> {
  const rows = await query<TemplateRow>(
    `SELECT ${TEMPLATE_COLUMNS} FROM catalog_template_version WHERE category_id = $1 AND status = 'published'`,
    [categoryId],
    db,
  );
  return rows[0] ? withChildren(db, rows[0]) : null;
}

export async function templateHistory(categoryId: string) {
  const rows = await query<TemplateRow>(
    `SELECT ${TEMPLATE_COLUMNS} FROM catalog_template_version WHERE category_id = $1 ORDER BY version_no DESC`,
    [categoryId],
  );
  return Promise.all(rows.map((row) => withChildren(getPool(), row)));
}

function parseRequirements(value: unknown): DocumentRequirement[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 30) fail("documentRequirements", "At most 30 document requirements");
  const seen = new Set<string>();
  return (value as unknown[]).map((item, i) => {
    const raw = (item ?? {}) as Input;
    const at = (name: string) => `documentRequirements[${i}].${name}`;
    const key = typeof raw.key === "string" && /^[a-z][a-z0-9_]{0,59}$/.test(raw.key) ? raw.key : fail(at("key"), "Must be a lower-case identifier");
    if (seen.has(key)) fail(at("key"), "Keys must be unique");
    seen.add(key);
    if (raw.party !== "organizer" && raw.party !== "participant") fail(at("party"), "Must be organizer or participant");
    const label = (name: string) => {
      const v = raw[name];
      if (typeof v !== "string" || !v.trim() || v.trim().length > 150) fail(at(name), "A label of 1..150 characters is required");
      return (v as string).trim();
    };
    const help = (name: string) => {
      const v = raw[name];
      if (v === undefined || v === null || v === "") return null;
      if (typeof v !== "string" || v.trim().length > 500) fail(at(name), "Too long");
      return (v as string).trim();
    };
    return {
      key, labelFa: label("labelFa"), labelEn: label("labelEn"), helpFa: help("helpFa"), helpEn: help("helpEn"),
      party: raw.party as DocumentRequirement["party"], required: raw.required === true,
      displayOrder: typeof raw.displayOrder === "number" && Number.isInteger(raw.displayOrder) ? raw.displayOrder : i * 10,
    };
  });
}

function parseAttributes(value: unknown): AttributeDefinition[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 100) fail("attributes", "At most 100 attributes");
  const seen = new Set<string>();
  return (value as unknown[]).map((item, i) => {
    let parsed: AttributeDefinition;
    try {
      parsed = parseDefinition(item, i);
    } catch (err) {
      const field = (err as { definitionField?: string }).definitionField;
      if (!field) throw err;
      throw badRequest("VALIDATION_FAILED", (err as Error).message, { field });
    }
    if (seen.has(parsed.key)) fail(`attributes[${i}].key`, "Keys must be unique");
    seen.add(parsed.key);
    return parsed;
  });
}

async function codes(db: Db, input: Input, field: string, list: ListName, kind: string | null): Promise<string[]> {
  const value = input[field];
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 50 || value.some((v) => typeof v !== "string")) fail(field, "Must be a list of codes");
  const wanted = [...new Set(value as string[])];
  const known = await listRows(db, list, false);
  for (const code of wanted) {
    const row = known.find((r) => r.code === code);
    if (!row || (kind && row.extra !== kind)) fail(field, `Unknown code "${code.slice(0, 40)}"`);
  }
  return wanted;
}

/**
 * Writes the category's draft template. Without a draft, one is opened as the next version
 * number; the published version stays in force until this draft is published.
 */
export async function saveTemplateDraft(operator: Operator, categoryId: string, input: Input) {
  const attributes = parseAttributes(input.attributes);
  const requirements = parseRequirements(input.documentRequirements);
  return withTransaction(async (db) => {
    // The category row serialises concurrent editors and publishers of one template.
    if ((await query("SELECT 1 FROM catalog_category WHERE category_id = $1 FOR UPDATE", [categoryId], db)).length === 0) {
      throw notFound("Category not found");
    }
    const quantityUnits = await codes(db, input, "quantityUnits", "units", "quantity");
    const priceUnits = await codes(db, input, "priceUnits", "units", "price");
    const packagingCodes = await codes(db, input, "packagingCodes", "packaging", null);
    const existing = (await query<TemplateRow>(
      `SELECT ${TEMPLATE_COLUMNS} FROM catalog_template_version WHERE category_id = $1 AND status = 'draft'`,
      [categoryId],
      db,
    ))[0];
    const before = existing ? await withChildren(db, existing) : null;
    let id: string;
    if (existing) {
      if (existing.row_version !== version(input.rowVersion)) throw stale();
      id = existing.template_version_id;
      await query(
        `UPDATE catalog_template_version SET quantity_units = $2, price_units = $3, packaging_codes = $4,
                row_version = row_version + 1 WHERE template_version_id = $1`,
        [id, quantityUnits, priceUnits, packagingCodes],
        db,
      );
      await query("DELETE FROM catalog_attribute WHERE template_version_id = $1", [id], db);
      await query("DELETE FROM catalog_document_requirement WHERE template_version_id = $1", [id], db);
    } else {
      id = randomUUID();
      const next = await query<{ n: number }>(
        "SELECT coalesce(max(version_no), 0) + 1 AS n FROM catalog_template_version WHERE category_id = $1",
        [categoryId],
        db,
      );
      await query(
        `INSERT INTO catalog_template_version (template_version_id, category_id, version_no, status, quantity_units, price_units, packaging_codes, created_by)
         VALUES ($1, $2, $3, 'draft', $4, $5, $6, $7)`,
        [id, categoryId, next[0].n, quantityUnits, priceUnits, packagingCodes, operator.id],
        db,
      );
    }
    for (const a of attributes) {
      await query(
        `INSERT INTO catalog_attribute (attribute_id, template_version_id, attribute_key, data_type, label_fa, label_en, help_fa,
                help_en, unit_label, required, min_value, max_value, max_length, options, display_order, applicability, visibility)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15, $16, $17)`,
        [randomUUID(), id, a.key, a.dataType, a.labelFa, a.labelEn, a.helpFa, a.helpEn, a.unitLabel, a.required, a.minValue,
          a.maxValue, a.maxLength, a.options ? JSON.stringify(a.options) : null, a.displayOrder, a.applicability, a.visibility],
        db,
      );
    }
    for (const r of requirements) {
      await query(
        `INSERT INTO catalog_document_requirement (requirement_id, template_version_id, requirement_key, label_fa, label_en,
                help_fa, help_en, party, required, display_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [randomUUID(), id, r.key, r.labelFa, r.labelEn, r.helpFa, r.helpEn, r.party, r.required, r.displayOrder],
        db,
      );
    }
    const after = (await loadTemplate(db, id))!;
    await audit(db, operator, "template_version", id, existing ? "draft_updated" : "draft_created", before, after);
    return after;
  });
}

/**
 * Publishes the draft: the previous published version is retired and stays readable, so
 * opportunities already bound to it keep their specification (D-146).
 */
export async function publishTemplate(operator: Operator, categoryId: string, input: Input) {
  const expected = version(input.rowVersion);
  return withTransaction(async (db) => {
    if ((await query("SELECT 1 FROM catalog_category WHERE category_id = $1 FOR UPDATE", [categoryId], db)).length === 0) {
      throw notFound("Category not found");
    }
    const draft = (await query<TemplateRow>(
      `SELECT ${TEMPLATE_COLUMNS} FROM catalog_template_version WHERE category_id = $1 AND status = 'draft' FOR UPDATE`,
      [categoryId],
      db,
    ))[0];
    if (!draft) throw conflict("NO_DRAFT_TEMPLATE", "This category has no draft template to publish");
    if (draft.row_version !== expected) throw stale();
    // Decision D-150: whoever created or edited this draft version cannot publish it. The
    // audit trail is the record of authorship, so it decides.
    const authored = await query(
      `SELECT 1 FROM catalog_audit
        WHERE entity_type = 'template_version' AND entity_id = $1 AND operator_id = $2
          AND action IN ('draft_created', 'draft_updated') LIMIT 1`,
      [draft.template_version_id, operator.id],
      db,
    );
    if (authored.length > 0) {
      throw forbidden("TEMPLATE_AUTHOR_CANNOT_PUBLISH", "A template version is published by someone other than its authors");
    }
    await query("UPDATE catalog_template_version SET status = 'retired' WHERE category_id = $1 AND status = 'published'", [categoryId], db);
    await query(
      `UPDATE catalog_template_version SET status = 'published', published_by = $2, published_at = clock_timestamp(),
              row_version = row_version + 1 WHERE template_version_id = $1`,
      [draft.template_version_id, operator.id],
      db,
    );
    const after = (await loadTemplate(db, draft.template_version_id))!;
    await audit(db, operator, "template_version", draft.template_version_id, "published", null, { categoryId, versionNo: after.versionNo });
    return after;
  });
}

// ----------------------------------------------------------------------------- reading

/** Everything the Admin catalog screens show, inactive entries included. */
export async function adminCatalog() {
  const db = getPool();
  const categories = await query<CategoryRow & { published_version: number | null; draft_version: number | null }>(
    `SELECT ${CATEGORY_COLUMNS},
            (SELECT version_no FROM catalog_template_version v WHERE v.category_id = c.category_id AND v.status = 'published') AS published_version,
            (SELECT version_no FROM catalog_template_version v WHERE v.category_id = c.category_id AND v.status = 'draft') AS draft_version
       FROM catalog_category c ORDER BY display_order, code`,
    [],
    db,
  );
  const products = await query<ProductRow>(`SELECT ${PRODUCT_COLUMNS} FROM catalog_product ORDER BY name_en`, [], db);
  return {
    categories: categories.map((c) => ({ ...categoryView(c), publishedTemplateVersion: c.published_version, draftTemplateVersion: c.draft_version })),
    products: products.map(productView),
    units: await readList("units"),
    packaging: await readList("packaging"),
    deliveryBases: await readList("delivery-bases"),
  };
}

export async function adminCategory(categoryId: string) {
  const row = (await query<CategoryRow>(`SELECT ${CATEGORY_COLUMNS} FROM catalog_category WHERE category_id = $1`, [categoryId]))[0];
  if (!row) throw notFound("Category not found");
  const products = await query<ProductRow>(`SELECT ${PRODUCT_COLUMNS} FROM catalog_product WHERE category_id = $1 ORDER BY name_en`, [categoryId]);
  return { category: categoryView(row), products: products.map(productView), templates: await templateHistory(categoryId) };
}

export async function auditTrail(opts: { entityType?: unknown; entityId?: unknown; limit?: unknown }) {
  const limit = Math.min(Math.max(Number(opts.limit) || 50, 1), 200);
  const rows = await query<{
    audit_id: string; entity_type: string; entity_id: string; action: string; operator_id: string;
    before_value: unknown; after_value: unknown; occurred_at: Date;
  }>(
    `SELECT audit_id, entity_type, entity_id, action, operator_id, before_value, after_value, occurred_at FROM catalog_audit
      WHERE ($1::text IS NULL OR entity_type = $1) AND ($2::text IS NULL OR entity_id = $2)
      ORDER BY occurred_at DESC, audit_id LIMIT $3`,
    [typeof opts.entityType === "string" && opts.entityType ? opts.entityType : null,
      typeof opts.entityId === "string" && opts.entityId ? opts.entityId : null, limit],
  );
  return {
    items: rows.map((r) => ({
      auditId: r.audit_id, entityType: r.entity_type, entityId: r.entity_id, action: r.action, operatorId: r.operator_id,
      before: r.before_value, after: r.after_value, at: r.occurred_at.toISOString(),
    })),
  };
}

/**
 * The catalog an organizer chooses from: active entries only, and for each category the
 * published template. Inactive entries stay readable on opportunities that already use them.
 */
export async function publicCatalog() {
  const db = getPool();
  const categories = await query<CategoryRow>(`SELECT ${CATEGORY_COLUMNS} FROM catalog_category WHERE active ORDER BY display_order, code`, [], db);
  const products = await query<ProductRow>(`SELECT ${PRODUCT_COLUMNS} FROM catalog_product WHERE active ORDER BY name_en`, [], db);
  const templates = await query<TemplateRow>(`SELECT ${TEMPLATE_COLUMNS} FROM catalog_template_version WHERE status = 'published'`, [], db);
  const byCategory = new Map<string, Template>();
  for (const row of templates) byCategory.set(row.category_id, await withChildren(db, row));
  const strip = <T extends { rowVersion: string; active: boolean }>({ rowVersion: _v, active: _a, ...rest }: T) => rest;
  return {
    categories: categories.map((c) => {
      const template = byCategory.get(c.category_id);
      return {
        ...strip(categoryView(c)),
        template: template
          ? {
              templateVersionId: template.templateVersionId, versionNo: template.versionNo, quantityUnits: template.quantityUnits,
              priceUnits: template.priceUnits, packagingCodes: template.packagingCodes, attributes: template.attributes,
              documentRequirements: template.documentRequirements,
            }
          : null,
      };
    }),
    products: products.map((p) => strip(productView(p))),
    units: (await readList("units", true)).map(strip),
    packaging: (await readList("packaging", true)).map(strip),
    deliveryBases: (await readList("delivery-bases", true)).map(strip),
  };
}
