import assert from "node:assert/strict";
import { randomUUID } from "crypto";
import {
  adminCategory, auditTrail, createCategory, createListEntry, createProduct, duplicateProducts, publicCatalog, publishTemplate,
  saveTemplateDraft, updateCategory, updateListEntry, updateProduct,
} from "../../src/catalog/catalog";
import { query } from "../../src/infra/db";
import { DomainError } from "../../src/infra/errors";
import { createDraft, submitDraft, updateDraft } from "../../src/opportunity/drafts";
import { onAllocationFinalized, onRemainderRequested } from "../../src/opportunity/lifecycle";
import { adminDetail, getOpportunity, listMarketplace } from "../../src/opportunity/queries";
import { approveOpportunity, rejectOpportunity } from "../../src/opportunity/review";
import { test } from "../harness";
import {
  actor, count, DEFAULT_CONFIG, draftInput, envelope, events, OPERATOR, PUBLISHER, republish, resetDb, setConfig, testCategory,
} from "./helpers";

const code = (p: Promise<unknown>) => p.then(() => "ok", (e: Error) => (e instanceof DomainError ? e.code : e.message));
const fresh = async (config: Record<string, unknown> = {}) => {
  await resetDb();
  await setConfig({ ...DEFAULT_CONFIG, ...config });
};
const problems = async (p: Promise<unknown>) =>
  p.then(() => [], (e: DomainError) => ((e.details?.problems ?? []) as Array<{ field: string; code: string }>).map((x) => `${x.field}:${x.code}`));
const attribute = (key: string, extra: Record<string, unknown> = {}) =>
  ({ key, dataType: "decimal", labelFa: `ویژگی ${key}`, labelEn: `Attribute ${key}`, ...extra });
const view = (id: string, partyId: string) => getOpportunity(id, partyId) as Promise<Record<string, any>>;

test("catalog seed: ten editable categories, each with a published template; examples state no threshold", async () => {
  await fresh();
  const seeded = ["base_oils", "lubricants", "bitumen", "fuel_oil", "diesel", "petroleum_solvents", "paraffin_wax", "petrochemicals", "additives", "other_petroleum"];
  const catalog = await publicCatalog();
  const found = catalog.categories.filter((c) => seeded.includes(c.code));
  assert.equal(found.length, 10);
  assert.ok(found.every((c) => c.template && c.labelFa && c.labelEn));
  for (const example of ["base_oils", "bitumen", "diesel"]) {
    const template = found.find((c) => c.code === example)!.template!;
    assert.ok(template.attributes.length >= 8, example);
    // Decision D-146: the examples invent no mandatory value, minimum or maximum.
    assert.ok(template.attributes.every((a) => !a.required && a.minValue === null && a.maxValue === null), example);
    assert.ok(template.documentRequirements.every((d) => !d.required), example);
  }
  const types = new Set(found.flatMap((c) => c.template!.attributes.map((a) => a.dataType)));
  for (const type of ["short_text", "long_text", "integer", "decimal", "numeric_range", "single_select", "boolean", "date"]) assert.ok(types.has(type as never), type);
  assert.ok(catalog.units.some((u) => u.code === "kg" && u.kind === "quantity"));
  assert.ok(catalog.deliveryBases.some((b) => b.scope === "domestic") && catalog.deliveryBases.some((b) => b.code === "fob" && b.scope === "international"));
});

test("catalog management: hierarchy, products, lists, audit history and stale-version refusal", async () => {
  await fresh();
  const parent = await createCategory(OPERATOR, { code: `t_${randomUUID().slice(0, 8)}`, labelFa: "والد", labelEn: "Parent" });
  const child = await createCategory(OPERATOR, { code: `t_${randomUUID().slice(0, 8)}`, labelFa: "فرزند", labelEn: "Child", parentCategoryId: parent.categoryId });
  assert.equal(child.parentCategoryId, parent.categoryId);
  assert.equal(await code(createCategory(OPERATOR, { code: parent.code, labelFa: "تکراری", labelEn: "Duplicate" })), "ALREADY_EXISTS");
  // A category cannot be moved under its own descendant.
  assert.equal(await code(updateCategory(OPERATOR, parent.categoryId, { rowVersion: parent.rowVersion, parentCategoryId: child.categoryId })), "VALIDATION_FAILED");

  const renamed = await updateCategory(OPERATOR, parent.categoryId, { rowVersion: parent.rowVersion, labelEn: "Parent renamed", active: false });
  assert.deepEqual([renamed.labelEn, renamed.active, renamed.rowVersion], ["Parent renamed", false, "2"]);
  assert.equal(await code(updateCategory(OPERATOR, parent.categoryId, { rowVersion: parent.rowVersion, labelEn: "stale" })), "VERSION_CONFLICT");
  assert.equal(await code(updateCategory(OPERATOR, parent.categoryId, { labelEn: "no version" })), "ROW_VERSION_REQUIRED");

  const product = await createProduct(OPERATOR, { categoryId: child.categoryId, nameFa: "روغن پایه", nameEn: "Base oil", grade: "SN-150", standardReference: "Supplier specification" });
  const off = await updateProduct(OPERATOR, product.productId, { rowVersion: product.rowVersion, active: false });
  assert.deepEqual([off.active, off.grade], [false, "SN-150"]);

  const unitCode = `u${randomUUID().slice(0, 6)}`;
  const unit = await createListEntry(OPERATOR, "units", { code: unitCode, kind: "quantity", labelFa: "واحد", labelEn: "Unit" });
  assert.equal(await code(createListEntry(OPERATOR, "units", { code: unitCode, kind: "price", labelFa: "واحد", labelEn: "Unit" })), "ALREADY_EXISTS");
  assert.equal(await code(createListEntry(OPERATOR, "units", { code: "x y", kind: "quantity", labelFa: "واحد", labelEn: "Unit" })), "VALIDATION_FAILED");
  const relabelled = await updateListEntry(OPERATOR, "units", unitCode, { rowVersion: unit.rowVersion, labelEn: "Unit 2", active: false });
  assert.deepEqual([relabelled.labelEn, relabelled.active, (relabelled as Record<string, unknown>).kind], ["Unit 2", false, "quantity"]);
  assert.equal(await code(updateListEntry(OPERATOR, "units", unitCode, { rowVersion: unit.rowVersion, active: true })), "VERSION_CONFLICT");

  const trail = (await auditTrail({ entityType: "category", entityId: parent.categoryId })).items;
  assert.deepEqual(trail.map((t) => t.action).sort(), ["created", "updated"]);
  const update = trail.find((t) => t.action === "updated")!;
  assert.deepEqual([(update.before as any).labelEn, (update.after as any).labelEn, update.operatorId], ["Parent", "Parent renamed", "operator-1"]);
  // Inactive entries leave the organizer's catalog and stay in the Admin one.
  const open = await publicCatalog();
  assert.ok(!open.categories.some((c) => c.categoryId === parent.categoryId) && !open.products.some((p) => p.productId === product.productId));
  assert.equal((await adminCategory(child.categoryId)).products.length, 1);
});

test("template versions: a published version is immutable; the next edit is a new version", async () => {
  await fresh();
  const category = await testCategory({ attributes: [attribute("viscosity", { unitLabel: "cSt" })], quantityUnits: ["kg"], priceUnits: ["IRR/kg"] });
  assert.deepEqual([category.template.versionNo, category.template.status], [1, "published"]);
  for (const sql of [
    "UPDATE catalog_attribute SET label_en = 'changed' WHERE template_version_id = $1",
    "DELETE FROM catalog_attribute WHERE template_version_id = $1",
    "UPDATE catalog_template_version SET quantity_units = '{t}' WHERE template_version_id = $1",
    "DELETE FROM catalog_template_version WHERE template_version_id = $1",
  ]) {
    assert.match(await code(query(sql, [category.template.templateVersionId])), /immutable|never deleted/, sql);
  }
  assert.equal(await code(saveTemplateDraft(OPERATOR, category.categoryId, { quantityUnits: ["IRR/kg"] })), "VALIDATION_FAILED");
  assert.equal(await code(saveTemplateDraft(OPERATOR, category.categoryId, { attributes: [attribute("a"), attribute("a")] })), "VALIDATION_FAILED");

  const draft = await saveTemplateDraft(OPERATOR, category.categoryId, { attributes: [attribute("viscosity"), attribute("sulfur")] });
  assert.deepEqual([draft.versionNo, draft.status, draft.attributes.length], [2, "draft", 2]);
  // The published version stays in force while the next one is drafted.
  assert.equal((await publicCatalog()).categories.find((c) => c.categoryId === category.categoryId)!.template!.versionNo, 1);
  // Decision D-150: the author cannot publish its own version, and neither can a later editor.
  assert.equal(await code(publishTemplate(OPERATOR, category.categoryId, { rowVersion: draft.rowVersion })), "TEMPLATE_AUTHOR_CANNOT_PUBLISH");
  const coEdited = await saveTemplateDraft(PUBLISHER, category.categoryId, { rowVersion: draft.rowVersion, attributes: [attribute("viscosity"), attribute("sulfur")] });
  assert.equal(await code(publishTemplate(PUBLISHER, category.categoryId, { rowVersion: coEdited.rowVersion })), "TEMPLATE_AUTHOR_CANNOT_PUBLISH");
  assert.equal(await count("catalog_template_version WHERE category_id = $1 AND status = 'draft'", [category.categoryId]), 1);
  const published = await publishTemplate({ id: "operator-3", correlationId: null }, category.categoryId, { rowVersion: coEdited.rowVersion });
  const trail = await query<{ action: string; operator_id: string }>(
    "SELECT action, operator_id FROM catalog_audit WHERE entity_id = $1 ORDER BY occurred_at, audit_id", [published.templateVersionId]);
  assert.deepEqual(trail.map((t) => `${t.action}:${t.operator_id}`).sort(), ["draft_created:operator-1", "draft_updated:operator-2", "published:operator-3"]);
  assert.deepEqual([published.versionNo, published.status], [2, "published"]);
  const history = (await adminCategory(category.categoryId)).templates.map((t) => `${t.versionNo}:${t.status}:${t.attributes.length}`);
  assert.deepEqual(history, ["2:published:2", "1:retired:1"]);
  assert.equal(await code(publishTemplate(PUBLISHER, category.categoryId, { rowVersion: "1" })), "NO_DRAFT_TEMPLATE");
});

test("concurrent catalog updates: one writer wins, the other is told to reload; one version is published", async () => {
  await fresh();
  const category = await testCategory();
  const edits = await Promise.all(
    ["A", "B", "C", "D"].map((name) => code(updateCategory(OPERATOR, category.categoryId, { rowVersion: category.rowVersion, labelEn: name }))),
  );
  assert.deepEqual(edits.sort(), ["VERSION_CONFLICT", "VERSION_CONFLICT", "VERSION_CONFLICT", "ok"]);

  const draft = await saveTemplateDraft(OPERATOR, category.categoryId, { attributes: [attribute("a")] });
  const saves = await Promise.all([1, 2, 3].map((n) =>
    code(saveTemplateDraft(OPERATOR, category.categoryId, { rowVersion: draft.rowVersion, attributes: [attribute(`a${n}`)] }))));
  assert.deepEqual(saves.sort(), ["VERSION_CONFLICT", "VERSION_CONFLICT", "ok"]);

  const current = (await adminCategory(category.categoryId)).templates.find((t) => t.status === "draft")!;
  const publishes = await Promise.all([1, 2, 3].map(() => code(publishTemplate(PUBLISHER, category.categoryId, { rowVersion: current.rowVersion }))));
  assert.deepEqual(publishes.sort(), ["NO_DRAFT_TEMPLATE", "NO_DRAFT_TEMPLATE", "ok"]);
  const rows = await query<{ status: string; n: string }>(
    "SELECT status, count(*)::text AS n FROM catalog_template_version WHERE category_id = $1 GROUP BY status ORDER BY status", [category.categoryId],
  );
  assert.deepEqual(rows.map((r) => `${r.status}:${r.n}`), ["published:1", "retired:1"]);
});

test("submission binds the template version; later catalog changes never reach the opportunity (D-146)", async () => {
  await fresh();
  const organizer = actor();
  const category = await testCategory({
    attributes: [
      attribute("viscosity", { unitLabel: "cSt", required: true }),
      attribute("grade", { dataType: "single_select", options: [{ value: "g1", labelFa: "گروه یک", labelEn: "Group I" }] }),
      attribute("supplier_note", { dataType: "short_text", visibility: "organizer_and_admin" }),
    ],
  });
  const product = await createProduct(OPERATOR, { categoryId: category.categoryId, nameFa: "روغن پایه", nameEn: "Base oil", grade: "SN-150" });
  const draft = await createDraft(organizer, draftInput({
    categoryId: category.categoryId, productId: product.productId, packagingCode: "drum",
    specifications: { viscosity: "030.50", grade: "g1", supplier_note: "Plant 7" },
    deliveryScope: "international", deliveryBasisCode: "fob", deliveryCountry: "IR", deliveryCity: "Bandar Abbas",
    deliveryLocation: "Jetty 4, berth B", producer: "Refinery X", deliveryStart: "2027-03-01", deliveryEnd: "2027-03-20",
    partialDeliveryAllowed: true, goodsPaymentTerms: "Letter of credit at sight",
  }));
  assert.deepEqual(draft.specifications, { viscosity: "30.5", grade: "g1", supplier_note: "Plant 7" });
  assert.equal(draft.specification, null);
  const submitted = await submitDraft(organizer, draft.opportunityId, draft.rowVersion);
  assert.equal(submitted.templateVersionId, category.template.templateVersionId);
  await approveOpportunity(draft.opportunityId, "approver-1", null);

  // The catalog moves on: labels change, an attribute is dropped, the product is retired.
  await updateCategory(OPERATOR, category.categoryId, { rowVersion: category.rowVersion, labelEn: "Renamed category" });
  await updateProduct(OPERATOR, product.productId, { rowVersion: product.rowVersion, nameEn: "Renamed product", active: false });
  const next = await republish(category.categoryId, { attributes: [attribute("grade_new", { required: true })] });
  assert.equal(next.versionNo, 2);

  const owner = await view(draft.opportunityId, organizer.partyId);
  assert.equal(owner.templateVersionId, category.template.templateVersionId);
  assert.deepEqual(
    [owner.specification.templateVersionNo, owner.specification.category.labelEn, owner.specification.product.nameEn, owner.specification.packaging.labelEn, owner.specification.deliveryBasis.code],
    [1, "Test category", "Base oil", "Drum", "fob"],
  );
  assert.deepEqual(owner.specification.attributes.map((a: any) => `${a.key}=${a.value}`), ["viscosity=30.5", "grade=g1", "supplier_note=Plant 7"]);
  assert.deepEqual([owner.producer, owner.deliveryLocation], ["Refinery X", "Jetty 4, berth B"]);

  // A participant sees the public terms only: no producer, no precise location, no hidden attribute.
  const participant = await view(draft.opportunityId, randomUUID());
  assert.deepEqual(participant.specification.attributes.map((a: any) => a.key), ["viscosity", "grade"]);
  assert.deepEqual([participant.producer, participant.deliveryLocation, participant.specifications], [undefined, undefined, undefined]);
  assert.deepEqual([participant.deliveryCity, participant.deliveryStart, participant.partialDeliveryAllowed, participant.goodsPaymentTerms],
    ["Bandar Abbas", "2027-03-01", true, "Letter of credit at sight"]);
  assert.ok(!JSON.stringify(participant).includes("Plant 7") && !JSON.stringify(participant).includes("Refinery X"));
  // The published event carries no specification, delivery or producer data.
  assert.ok(!JSON.stringify((await events("opportunity.published", draft.opportunityId))[0]).includes("Refinery X"));
  const admin = await adminDetail(draft.opportunityId) as Record<string, any>;
  assert.deepEqual([admin.producer, admin.specification.attributes.length], ["Refinery X", 3]);
});

test("delivery details: hidden during the competition, shown only to the holder of a finalized allocation (D-151)", async () => {
  await fresh();
  const organizer = actor();
  const [winner, loser] = [actor(), actor()];
  const draft = await createDraft(organizer, draftInput({ producer: "Refinery X", deliveryScope: "domestic", deliveryCity: "Tehran", deliveryLocation: "Plant 7, Gate 2" }));
  await submitDraft(organizer, draft.opportunityId, draft.rowVersion);
  await approveOpportunity(draft.opportunityId, "approver-1", null);
  const sees = async (who: { partyId: string }) => {
    const v = await view(draft.opportunityId, who.partyId);
    return [v.producer ?? null, v.deliveryLocation ?? null, v.deliveryCity];
  };
  assert.deepEqual(await sees(winner), [null, null, "Tehran"]);

  const finalized = envelope("allocation.finalized", {
    opportunity_id: draft.opportunityId, allocation_id: randomUUID(), finalized_at: new Date().toISOString(),
    participant_party_id: winner.partyId, organizer_party_id: organizer.partyId,
  });
  await onAllocationFinalized(finalized);
  await onAllocationFinalized(finalized); // delivered twice: one record
  assert.equal(await count("opportunity_counterparty"), 1);
  assert.deepEqual(await sees(winner), ["Refinery X", "Plant 7, Gate 2", "Tehran"]);
  assert.deepEqual(await sees(loser), [null, null, "Tehran"]);
  // The marketplace list never carries them, for anyone.
  assert.ok(!JSON.stringify(await listMarketplace(winner.partyId, {})).includes("Plant 7"));
  // An event without a counterparty is refused instead of disclosing to nobody in particular.
  await assert.rejects(onAllocationFinalized(envelope("allocation.finalized", { opportunity_id: draft.opportunityId, allocation_id: randomUUID(), finalized_at: new Date().toISOString() })));
});

test("published opportunity: product, specification and commercial terms cannot change (D-146, D-147)", async () => {
  await fresh();
  const organizer = actor();
  const draft = await createDraft(organizer, draftInput({ specifications: { viscosity_grade: "SN-150" }, deliveryScope: "domestic", deliveryCity: "Tehran" }));
  await submitDraft(organizer, draft.opportunityId, draft.rowVersion);
  await approveOpportunity(draft.opportunityId, "approver-1", null);
  assert.equal(await code(updateDraft(organizer, draft.opportunityId, "3", { deliveryCity: "Tabriz" })), "NOT_EDITABLE");
  for (const assignment of [
    "delivery_city = 'Tabriz'", "category_id = NULL", "template_version_id = NULL", "specification_snapshot = '{}'::jsonb",
    "specification_values = '{}'::jsonb", "producer = 'Other'", "goods_payment_terms = 'Cash'", "packaging_code = 'bulk'",
    "delivery_start = '2030-01-01'", "partial_delivery_allowed = TRUE", "document_requirements = '[]'::jsonb || '[1]'::jsonb",
  ]) {
    assert.match(await code(query(`UPDATE opportunity SET ${assignment} WHERE opportunity_id = $1`, [draft.opportunityId])), /locked at publication/, assignment);
  }
  assert.equal((await view(draft.opportunityId, organizer.partyId)).deliveryCity, "Tehran");
});

test("draft continuation after catalog changes: the draft opens and saves; submission reports what changed", async () => {
  await fresh();
  const organizer = actor();
  const category = await testCategory({ attributes: [attribute("old_value"), attribute("kept")] });
  const product = await createProduct(OPERATOR, { categoryId: category.categoryId, nameFa: "محصول", nameEn: "Product" });
  const draft = await createDraft(organizer, draftInput({
    categoryId: category.categoryId, productId: product.productId, specifications: { old_value: "1", kept: "2" },
  }));

  await republish(category.categoryId, { attributes: [attribute("kept"), attribute("added", { required: true })], quantityUnits: ["t"] });
  await updateProduct(OPERATOR, product.productId, { rowVersion: product.rowVersion, active: false });

  // The saved values are still there, and unrelated fields can still be saved.
  const reopened = await view(draft.opportunityId, organizer.partyId);
  assert.deepEqual(reopened.specifications, { old_value: "1", kept: "2" });
  const saved = await updateDraft(organizer, draft.opportunityId, draft.rowVersion, { title: "Continued later" });
  assert.equal(saved.title, "Continued later");

  assert.deepEqual((await problems(submitDraft(organizer, draft.opportunityId, saved.rowVersion))).sort(), [
    "productId:PRODUCT_NOT_AVAILABLE", "quantityUnit:UNIT_NOT_APPROVED", "specifications.added:REQUIRED", "specifications.old_value:UNKNOWN_ATTRIBUTE",
  ]);
  // Saving the specification again is checked against the template in force now.
  assert.equal(await code(updateDraft(organizer, draft.opportunityId, saved.rowVersion, { specifications: { old_value: "1" } })), "SPECIFICATION_INVALID");
  const fixed = await updateDraft(organizer, draft.opportunityId, saved.rowVersion, {
    specifications: { kept: "2", added: "3" }, productId: null, quantityUnit: "t", priceUnit: "IRR/t",
  });
  const submitted = await submitDraft(organizer, draft.opportunityId, fixed.rowVersion);
  assert.equal(submitted.specification!.templateVersionNo, 2);

  // A returned draft is unbound, and binds again on the next submission.
  await rejectOpportunity(draft.opportunityId, "approver-1", "Please correct the title", null);
  const returned = await view(draft.opportunityId, organizer.partyId);
  assert.deepEqual([returned.state, returned.templateVersionId, returned.specification, returned.specifications], ["Draft", null, null, { kept: "2", added: "3" }]);
});

test("draft terms: catalog references are checked; a new category clears the old product and values", async () => {
  await fresh();
  const organizer = actor();
  const other = await testCategory({ attributes: [attribute("x")] });
  const product = await createProduct(OPERATOR, { categoryId: other.categoryId, nameFa: "محصول", nameEn: "Product" });
  assert.equal(await code(createDraft(organizer, draftInput({ productId: product.productId }))), "PRODUCT_NOT_AVAILABLE");
  assert.equal(await code(createDraft(organizer, draftInput({ categoryId: randomUUID() }))), "CATEGORY_NOT_AVAILABLE");
  assert.equal(await code(createDraft(organizer, draftInput({ packagingCode: "crate" }))), "PACKAGING_NOT_APPROVED");
  assert.equal(await code(createDraft(organizer, draftInput({ deliveryScope: "domestic", deliveryBasisCode: "fob" }))), "DELIVERY_BASIS_NOT_AVAILABLE");
  assert.equal(await code(createDraft(organizer, draftInput({ specifications: { api_group: "group_9" } }))), "SPECIFICATION_INVALID");
  assert.equal(await code(createDraft(organizer, draftInput({ deliveryStart: "2027-02-30" }))), "VALIDATION_FAILED");
  assert.equal(await code(createDraft(organizer, draftInput({ deliveryStart: "2027-03-10", deliveryEnd: "2027-03-01" }))), "CONSTRAINT_VIOLATED");

  const draft = await createDraft(organizer, draftInput({ categoryId: other.categoryId, productId: product.productId, specifications: { x: "1" } }));
  const moved = await updateDraft(organizer, draft.opportunityId, draft.rowVersion, { categoryId: draftInput().categoryId });
  assert.deepEqual([moved.productId, moved.specifications], [null, {}]);

  // Delivery and commercial terms are informational: a draft without any of them is submitted.
  const bare = await createDraft(organizer, draftInput());
  assert.equal((await submitDraft(organizer, bare.opportunityId, bare.rowVersion)).state, "Pending approval");
  const uncategorised = await createDraft(organizer, draftInput({ categoryId: null }));
  assert.deepEqual(await problems(submitDraft(organizer, uncategorised.opportunityId, uncategorised.rowVersion)), ["categoryId:REQUIRED"]);
  const badUnit = await createDraft(organizer, draftInput({ quantityUnit: "IRR/kg" }));
  assert.deepEqual(await problems(submitDraft(organizer, badUnit.opportunityId, badUnit.rowVersion)), ["quantityUnit:UNIT_NOT_APPROVED"]);
});

test("remainder opportunity inherits the parent's bound specification and terms unchanged (D-010, D-146)", async () => {
  await fresh({ "remainder.start_delay_minutes": 30 });
  const organizer = actor();
  const category = await testCategory({ attributes: [attribute("viscosity")] });
  const draft = await createDraft(organizer, draftInput({
    categoryId: category.categoryId, specifications: { viscosity: "30" }, automaticExtensionEnabled: true,
    deliveryScope: "domestic", deliveryBasisCode: "ex_works_domestic", deliveryCity: "Arak", producer: "Refinery X",
  }));
  await submitDraft(organizer, draft.opportunityId, draft.rowVersion);
  await approveOpportunity(draft.opportunityId, "approver-1", null);
  // The catalog changes before the remainder is created.
  await republish(category.categoryId, { attributes: [attribute("replaced", { required: true })] });

  await onRemainderRequested(envelope("competition.remainder_requested", { opportunity_id: draft.opportunityId, remaining_quantity: "40" }));
  const childId = (await query<{ opportunity_id: string }>("SELECT opportunity_id FROM opportunity WHERE parent_opportunity_id = $1", [draft.opportunityId]))[0].opportunity_id;
  const [parent, child] = await Promise.all([view(draft.opportunityId, organizer.partyId), view(childId, organizer.partyId)]);
  assert.deepEqual(child.specification, parent.specification);
  assert.deepEqual(
    [child.templateVersionId, child.categoryId, child.deliveryCity, child.deliveryBasisCode, child.producer, child.specifications],
    [category.template.templateVersionId, category.categoryId, "Arak", "ex_works_domestic", "Refinery X", { viscosity: "30" }],
  );
  assert.match(await code(query("UPDATE opportunity SET delivery_city = 'Qom' WHERE opportunity_id = $1", [childId])), /locked at publication/);
});

// A sensitive command takes each operator token once, so a repeat always comes with a new token and is
// stopped, if at all, by the command itself. These call the command twice, as such a repeat would.
test("command repeat with a new token: a category and a list entry are refused by their code, a product by what identifies it (D-234)", async () => {
  await fresh();
  const categoryInput = { code: `t_${randomUUID().slice(0, 8)}`, labelFa: "دسته", labelEn: "Category" };
  const category = await createCategory(OPERATOR, categoryInput);
  assert.equal(await code(createCategory(OPERATOR, categoryInput)), "ALREADY_EXISTS");
  assert.equal(await count("catalog_category WHERE code = $1", [categoryInput.code]), 1);

  const unitInput = { code: `u${randomUUID().slice(0, 6)}`, kind: "quantity", labelFa: "واحد", labelEn: "Unit" };
  await createListEntry(OPERATOR, "units", unitInput);
  assert.equal(await code(createListEntry(OPERATOR, "units", unitInput)), "ALREADY_EXISTS");

  // Nothing in the request identifies the command, so the repeat is stopped by the product's identity:
  // the same category, grade, standard reference and name is the product that already exists (D-234).
  const productInput = { categoryId: category.categoryId, nameFa: "روغن پایه", nameEn: "Base oil", grade: "SN-150" };
  const first = await createProduct(OPERATOR, productInput);
  const repeat = await createProduct(OPERATOR, productInput).then(() => null, (e: DomainError) => e);
  assert.deepEqual([repeat?.code, repeat?.details], ["PRODUCT_ALREADY_EXISTS", { productId: first.productId, active: true }]);
  assert.equal(await count("catalog_product WHERE category_id = $1 AND name_en = 'Base oil'", [category.categoryId]), 1);

  // An update names the version it was made against: the repeat is told to reload.
  const renamed = await updateProduct(OPERATOR, first.productId, { rowVersion: first.rowVersion, nameEn: "Base oil A" });
  assert.equal(renamed.nameEn, "Base oil A");
  assert.equal(await code(updateProduct(OPERATOR, first.productId, { rowVersion: first.rowVersion, nameEn: "Base oil A" })), "VERSION_CONFLICT");
});

test("command repeat with a new token: a rejection is applied once", async () => {
  await fresh();
  const organizer = actor();
  const draft = await createDraft(organizer, draftInput());
  await submitDraft(organizer, draft.opportunityId, draft.rowVersion);
  assert.equal((await rejectOpportunity(draft.opportunityId, "approver-1", "The base price is not on the product sheet", null)).state, "Draft");
  assert.equal(await code(rejectOpportunity(draft.opportunityId, "approver-1", "The base price is not on the product sheet", null)), "NOT_PENDING_APPROVAL");
  assert.equal(await count("opportunity_approval WHERE opportunity_id = $1 AND decision = 'rejected'", [draft.opportunityId]), 1);
});

test("catalog D-234: one product per category, grade, standard reference and name; letter variants, digits, spaces and case do not make a new one", async () => {
  const category = await createCategory(OPERATOR, { code: `t_${randomUUID().slice(0, 8)}`, labelFa: "دسته", labelEn: "Category" });
  const other = await createCategory(OPERATOR, { code: `t_${randomUUID().slice(0, 8)}`, labelFa: "دیگر", labelEn: "Other" });
  const base = { categoryId: category.categoryId, nameFa: "روغن پایه ۱۵۰", nameEn: "Base Oil 150", grade: "SN-150", standardReference: "ISIRI 1234" };
  const refusal = (input: Record<string, unknown>) => createProduct(OPERATOR, input).then(() => null, (e: DomainError) => e);
  const first = await createProduct(OPERATOR, base);

  // The same product again, typed differently: Arabic letters and digits, extra spaces, other case, a joiner, another English name.
  const again = await refusal({ ...base, nameFa: "  روغن   پايه ١٥٠ ", nameEn: "Something else", grade: "sn-150", standardReference: "isiri  1234" });
  assert.deepEqual([again?.code, again?.getStatus(), again?.details], ["PRODUCT_ALREADY_EXISTS", 409, { productId: first.productId, active: true }]);
  // Written with a zero-width non-joiner, with a space or joined, and a grade with or without a space: one product.
  for (const nameFa of ["روغن\u200Cپایه ۱۵۰", "روغنپایه۱۵۰", "روغن\u200Dپایه 150"]) {
    assert.equal((await refusal({ ...base, nameFa, nameEn: "Another name", grade: "SN - 150" }))?.code, "PRODUCT_ALREADY_EXISTS", nameFa);
  }
  assert.equal((await refusal({ ...base, nameFa: "نام دیگر", nameEn: "BaseOil150", grade: "S N-150" }))?.code, "PRODUCT_ALREADY_EXISTS");
  // A match in the English name is enough as well.
  assert.equal((await refusal({ ...base, nameFa: "نام دیگر", nameEn: "BASE  oil 150" }))?.code, "PRODUCT_ALREADY_EXISTS");
  // Another grade, another standard reference, or another category: a different product.
  const grade = await createProduct(OPERATOR, { ...base, grade: "SN-500" });
  await createProduct(OPERATOR, { ...base, standardReference: null });
  await createProduct(OPERATOR, { ...base, categoryId: other.categoryId });
  assert.equal(await count("catalog_product WHERE category_id = $1", [category.categoryId]), 3);

  // An inactive product still counts.
  const off = await updateProduct(OPERATOR, first.productId, { rowVersion: first.rowVersion, active: false });
  assert.deepEqual([(await refusal(base))?.code, (await refusal(base))?.details], ["PRODUCT_ALREADY_EXISTS", { productId: first.productId, active: false }]);

  // A change is checked too: the other grade cannot be renamed into the first product; its description can change freely.
  assert.equal(await code(updateProduct(OPERATOR, grade.productId, { rowVersion: grade.rowVersion, grade: "SN-150" })), "PRODUCT_ALREADY_EXISTS");
  assert.equal((await updateProduct(OPERATOR, grade.productId, { rowVersion: grade.rowVersion, descriptionEn: "heavier" })).descriptionEn, "heavier");
  // Writing the same product in another spelling is not a change of what it is.
  assert.equal((await updateProduct(OPERATOR, first.productId, { rowVersion: off.rowVersion, nameEn: "base oil 150" })).nameEn, "base oil 150");
  // The stored text is what was typed, not the compared form.
  assert.equal(await count("catalog_product WHERE product_id = $1 AND name_fa = 'روغن پایه ۱۵۰' AND grade = 'SN-150'", [first.productId]), 1);

  // Repeated clicks and concurrent requests: one succeeds.
  const burst = await Promise.all(Array.from({ length: 6 }, () => refusal({ ...base, grade: "SN-650" })));
  assert.deepEqual([burst.filter((r) => r === null).length, burst.filter((r) => r?.code === "PRODUCT_ALREADY_EXISTS").length], [1, 5]);

  // Records from before the rule are reported, not removed, and can still be switched off or described.
  const twin = (await query<{ product_id: string }>(
    `INSERT INTO catalog_product (product_id, category_id, name_fa, name_en, grade, standard_reference)
     VALUES (gen_random_uuid(), $1, 'روغن پايه 150', 'Old entry', 'SN-150', 'ISIRI 1234') RETURNING product_id`, [category.categoryId]))[0].product_id;
  const groups = (await duplicateProducts()).filter((g) => g.categoryId === category.categoryId);
  assert.deepEqual(groups.map((g) => g.products.map((p) => p.productId).sort()), [[first.productId, twin].sort()]);
  const twinRow = (await adminCategory(category.categoryId)).products.find((p) => p.productId === twin)!;
  assert.equal((await updateProduct(OPERATOR, twin, { rowVersion: twinRow.rowVersion, active: false })).active, false);
  assert.equal(await count("catalog_product WHERE category_id = $1", [category.categoryId]), 5);

  // "The same Persian or the same English name" links products in a chain: A and B share nothing,
  // C shares its Persian name with A and its English name with B. All three are one group.
  const chain = await createCategory(OPERATOR, { code: `t_${randomUUID().slice(0, 8)}`, labelFa: "زنجیره", labelEn: "Chain" });
  const raw = async (nameFa: string, nameEn: string) => (await query<{ product_id: string }>(
    `INSERT INTO catalog_product (product_id, category_id, name_fa, name_en, grade) VALUES (gen_random_uuid(), $1, $2, $3, 'G') RETURNING product_id`,
    [chain.categoryId, nameFa, nameEn]))[0].product_id;
  const a = await raw("الف", "one");
  const b = await raw("ب", "two");
  const single = await raw("ج", "three");
  const c = await raw("الف", "two");
  const chained = (await duplicateProducts()).filter((g) => g.categoryId === chain.categoryId);
  assert.deepEqual(chained.map((g) => g.products.map((p) => p.productId).sort()), [[a, b, c].sort()]);
  assert.equal(chained.flatMap((g) => g.products).some((p) => p.productId === single), false);
});
