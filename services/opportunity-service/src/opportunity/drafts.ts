import { randomUUID } from "crypto";
import { OUTSIDE_OPERATING_HOURS, operatingHoursProblem } from "./operating-hours";
import type { PoolClient } from "pg";
import { Frac, fromNumeric, parseDecimal } from "../domain/decimal";
import { fullOfferAllocation } from "@hamsu/shared";
import { CONFIG_KEYS, readConfig, requireConfig, requireNumber } from "../infra/config";
import { query, withTransaction } from "../infra/db";
import { badRequest, conflict, forbidden, notFound, unprocessable } from "../infra/errors";
import type { Actor } from "../infra/identity";
import { ownerView, SELECT_COLUMNS, type OpportunityRow } from "./model";
import { dbNow, loadOpportunity, recordHistory, transition } from "./store";
import { documentProblems, resetDocumentReviews } from "../documents/documents";
import { applyTermChanges, bindSpecification, parseTermDocuments } from "./terms";

type Kind = "text" | "decimal" | "bool" | "int" | "time" | "mode" | "uuid" | "date" | "scope";

/** Organizer-editable fields. Only fields the documents define are accepted. */
const FIELDS: Record<string, { column: string; kind: Kind; max?: number }> = {
  title: { column: "title", kind: "text", max: 200 },
  mode: { column: "competition_mode", kind: "mode" },
  divisible: { column: "divisible", kind: "bool" },
  transactionCurrency: { column: "transaction_currency", kind: "text", max: 10 },
  priceUnit: { column: "price_unit", kind: "text", max: 50 },
  quantityUnit: { column: "quantity_unit", kind: "text", max: 50 },
  quantityCap: { column: "qcap", kind: "decimal" },
  minimumQuantity: { column: "qmin", kind: "decimal" },
  quantityStep: { column: "quantity_step", kind: "decimal" },
  basePrice: { column: "base_price", kind: "decimal" },
  priceStep: { column: "price_step", kind: "decimal" },
  maxPriceStep: { column: "max_price_step", kind: "decimal" },
  priceWeight: { column: "price_weight", kind: "decimal" },
  quantityWeight: { column: "quantity_weight", kind: "decimal" },
  minAllocationQuantity: { column: "min_allocation_quantity", kind: "decimal" },
  minTotalAllocation: { column: "min_total_allocation", kind: "decimal" },
  maxWinnerCount: { column: "max_winner_count", kind: "int" },
  fullCompletionRequired: { column: "full_completion_required", kind: "bool" },
  automaticExtensionEnabled: { column: "automatic_extension_enabled", kind: "bool" },
  startTime: { column: "start_time", kind: "time" },
  endTime: { column: "end_time", kind: "time" },
  withdrawalDeadline: { column: "withdrawal_deadline", kind: "time" },
  // Product and catalog references (D-146).
  categoryId: { column: "category_id", kind: "uuid" },
  productId: { column: "product_id", kind: "uuid" },
  packagingCode: { column: "packaging_code", kind: "text", max: 40 },
  standardReference: { column: "standard_reference", kind: "text", max: 300 },
  producer: { column: "producer", kind: "text", max: 200 },
  // Delivery and commercial terms: informational, none mandatory (D-147).
  deliveryScope: { column: "delivery_scope", kind: "scope" },
  deliveryBasisCode: { column: "delivery_basis_code", kind: "text", max: 40 },
  deliveryCountry: { column: "delivery_country", kind: "text", max: 100 },
  deliveryProvince: { column: "delivery_province", kind: "text", max: 100 },
  deliveryCity: { column: "delivery_city", kind: "text", max: 100 },
  deliveryLocation: { column: "delivery_location", kind: "text", max: 500 },
  deliveryStart: { column: "delivery_start", kind: "date" },
  deliveryEnd: { column: "delivery_end", kind: "date" },
  partialDeliveryAllowed: { column: "partial_delivery_allowed", kind: "bool" },
  inspectionRequirements: { column: "inspection_requirements", kind: "text", max: 2000 },
  qualityCertificates: { column: "quality_certificates", kind: "text", max: 2000 },
  goodsPaymentTerms: { column: "goods_payment_terms", kind: "text", max: 2000 },
};
/** Request fields stored as JSON documents; parsed by `parseTermDocuments`. */
const DOCUMENT_FIELDS = new Set(["specifications", "documentRequirements"]);
const NOT_NULL = new Set(["divisible", "transactionCurrency", "quantityCap", "fullCompletionRequired", "automaticExtensionEnabled"]);

function invalid(field: string, message: string): never {
  throw badRequest("VALIDATION_FAILED", message, { field });
}

/** Converts request fields into column values. Decimals stay exact strings end to end. */
function toColumns(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...parseTermDocuments(input) };
  for (const [field, value] of Object.entries(input)) {
    if (value === undefined || DOCUMENT_FIELDS.has(field)) continue;
    const spec = FIELDS[field];
    if (!spec) invalid(field, "Unknown field");
    if (value === null) {
      if (NOT_NULL.has(field)) invalid(field, "This field cannot be empty");
      out[spec.column] = null;
      continue;
    }
    switch (spec.kind) {
      case "text": {
        if (typeof value !== "string") invalid(field, "Must be text");
        const text = (value as string).trim();
        if (!text || text.length > spec.max!) invalid(field, `Must be 1..${spec.max} characters`);
        out[spec.column] = field === "transactionCurrency" ? text.toUpperCase() : text;
        break;
      }
      case "mode":
        if (value !== "auction" && value !== "tender") invalid(field, "Must be auction or tender");
        out[spec.column] = value;
        break;
      case "scope":
        if (value !== "domestic" && value !== "international") invalid(field, "Must be domestic or international");
        out[spec.column] = value;
        break;
      case "uuid":
        if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
          invalid(field, "Must be an identifier");
        }
        out[spec.column] = (value as string).toLowerCase();
        break;
      case "date": {
        const time = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T00:00:00Z`) : NaN;
        if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value) invalid(field, "Must be a calendar date (YYYY-MM-DD)");
        out[spec.column] = value;
        break;
      }
      case "bool":
        if (typeof value !== "boolean") invalid(field, "Must be true or false");
        out[spec.column] = value;
        break;
      case "int":
        if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 100000) {
          invalid(field, "Must be a positive whole number");
        }
        out[spec.column] = value;
        break;
      case "decimal": {
        const parsed = parseDecimal(value);
        if (!parsed || !parsed.isPositive()) invalid(field, "Must be a positive decimal string");
        out[spec.column] = parsed!.toDecimal();
        break;
      }
      case "time": {
        // Millisecond precision, with an explicit zone (competition-rules.md §4.5).
        if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(value)) {
          invalid(field, "Must be an ISO 8601 date-time with a time zone");
        }
        const time = new Date(value as string);
        if (Number.isNaN(time.getTime())) invalid(field, "Must be a valid date-time");
        out[spec.column] = time.toISOString();
        break;
      }
    }
  }
  return out;
}

async function requireAllowedCurrency(db: PoolClient, currency: string): Promise<void> {
  // Decisions D-016 / D-036: only currencies on the Admin Panel allowlist.
  const allow = await requireConfig<unknown>(CONFIG_KEYS.currencyAllowlist, db);
  if (!Array.isArray(allow.value) || !allow.value.includes(currency)) {
    throw unprocessable("CURRENCY_NOT_ALLOWED", "This transaction currency is not permitted", { field: "transactionCurrency" });
  }
}

/** A CHECK constraint across fields (weights, delivery window, …) refused the values. */
function inconsistent(err: { code?: string; constraint?: string }): never {
  if (err.code === "23514") {
    throw unprocessable("CONSTRAINT_VIOLATED", "The values are inconsistent with each other", { constraint: err.constraint });
  }
  throw err;
}

const QUANTITY_COLUMNS = ["qcap", "qmin", "quantity_step", "min_allocation_quantity", "min_total_allocation"] as const;

/**
 * Decision D-235 (owner requirement on creating and editing): a quantity that is not an exact
 * multiple of the quantity step is refused when it is entered, not only at submission. `stored` is
 * the draft before the edit, or null for a new one.
 *
 * A draft without a step yet stays saveable: there is nothing to compare with. An edit that supplies
 * none of the quantities is not refused for a value stored earlier; that value is left as it is,
 * never corrected for the organizer, and still blocks submission.
 */
function requireQuantitiesOnStep(stored: OpportunityRow | null, columns: Record<string, unknown>): void {
  if (!QUANTITY_COLUMNS.some((name) => columns[name] !== undefined)) return;
  const result = { ...(stored ?? {}), ...columns } as OpportunityRow;
  const problems = quantityStepProblems(result, null);
  if (problems.length > 0) {
    throw unprocessable("QUANTITY_NOT_ON_STEP", "A quantity is not an exact multiple of the quantity step", { field: problems[0].field, problems });
  }
}

/** Creates a Draft. Nothing is visible to other users and no quota is consumed. */
export async function createDraft(actor: Actor, input: Record<string, unknown>) {
  const columns = toColumns(input);
  if (columns.transaction_currency === undefined) invalid("transactionCurrency", "Required");
  if (columns.qcap === undefined) invalid("quantityCap", "Required");
  requireQuantitiesOnStep(null, columns);
  return withTransaction(async (db) => {
    await requireAllowedCurrency(db, columns.transaction_currency as string);
    await applyTermChanges(db, null, columns);
    const id = randomUUID();
    const names = Object.keys(columns);
    const rows = await query<OpportunityRow>(
      `INSERT INTO opportunity
         (opportunity_id, organizer_party_id, created_by_account_id, state, created_at, updated_at${names.map((n) => `, ${n}`).join("")})
       VALUES ($1, $2, $3, 'Draft', clock_timestamp(), clock_timestamp()${names.map((_, i) => `, $${i + 4}`).join("")})
       RETURNING ${SELECT_COLUMNS}`,
      [id, actor.partyId, actor.accountId, ...names.map((n) => columns[n])],
      db,
    ).catch(inconsistent);
    await recordHistory(db, id, null, "Draft", { type: "organizer", id: actor.accountId, correlationId: actor.correlationId }, null);
    return ownerView(rows[0]);
  });
}

async function ownDraft(db: PoolClient, actor: Actor, id: string, expectedVersion: string | null): Promise<OpportunityRow> {
  const row = await loadOpportunity(db, id, true);
  // Another organizer's draft is indistinguishable from a missing one.
  if (!row || row.organizer_party_id !== actor.partyId) throw notFound("Opportunity not found");
  if (row.state !== "Draft") throw conflict("NOT_EDITABLE", "Only a draft can be edited or submitted");
  if (expectedVersion !== null && expectedVersion !== row.row_version) {
    throw conflict("VERSION_CONFLICT", "The draft was changed elsewhere; reload it", { rowVersion: row.row_version });
  }
  return row;
}

export function parseIfMatch(value: string | string[] | undefined): string {
  const raw = (Array.isArray(value) ? value[0] : value)?.trim().replace(/^W\//, "").replace(/^"|"$/g, "") ?? "";
  if (!/^\d{1,18}$/.test(raw)) throw badRequest("IF_MATCH_REQUIRED", "If-Match must carry the draft rowVersion");
  return raw;
}

/** Edits a Draft with optimistic concurrency: a stale `rowVersion` is refused, never merged. */
export async function updateDraft(actor: Actor, id: string, expectedVersion: string, input: Record<string, unknown>) {
  const columns = toColumns(input);
  return withTransaction(async (db) => {
    const row = await ownDraft(db, actor, id, expectedVersion);
    if (row.is_remainder) throw forbidden("NOT_EDITABLE", "A remainder opportunity is not edited");
    if (columns.transaction_currency !== undefined) await requireAllowedCurrency(db, columns.transaction_currency as string);
    requireQuantitiesOnStep(row, columns);
    await applyTermChanges(db, row, columns);
    const names = Object.keys(columns);
    if (names.length === 0) return ownerView(row);
    const rows = await query<OpportunityRow>(
      `UPDATE opportunity
          SET row_version = row_version + 1, updated_at = clock_timestamp()${names.map((n, i) => `, ${n} = $${i + 2}`).join("")}
        WHERE opportunity_id = $1 RETURNING ${SELECT_COLUMNS}`,
      [id, ...names.map((n) => columns[n])],
      db,
    ).catch(inconsistent);
    return ownerView(rows[0]);
  });
}

export type Problem = { field: string; code: string };

/**
 * Completeness and consistency of a draft before submission (opportunity-publishing.md §2;
 * competition-rules.md §3, §5.5, §5.5A, §10.1). Returns every problem at once so the form
 * can show them together.
 */
/**
 * Decisions D-235 and D-244: the total quantity, the minimum offer quantity, the minimum allocation
 * per winner and the minimum total allocation are exact multiples of the quantity step. Nothing is
 * rounded; a value that is not a multiple is refused with the field it belongs to.
 *
 * Decision D-245 (rule versions with full-offer allocation): the minimum allocation per winner is
 * the minimum offer quantity. A separate value is accepted only when it equals it.
 */
export function quantityStepProblems(row: OpportunityRow, ruleVersion: string | null): Problem[] {
  const problems: Problem[] = [];
  const step = fromNumeric(row.quantity_step);
  if (!step || !step.isPositive()) return problems;
  const multiple = (field: string, value: string | null) => {
    const quantity = fromNumeric(value);
    if (quantity && !quantity.div(step).isInteger()) problems.push({ field, code: "NOT_A_MULTIPLE_OF_QUANTITY_STEP" });
  };
  multiple("quantityCap", row.qcap);
  multiple("minimumQuantity", row.qmin);
  multiple("minAllocationQuantity", row.min_allocation_quantity);
  multiple("minTotalAllocation", row.min_total_allocation);
  const minAllocation = fromNumeric(row.min_allocation_quantity);
  const qmin = fromNumeric(row.qmin);
  if (fullOfferAllocation(ruleVersion) && minAllocation && qmin && !minAllocation.eq(qmin)) {
    problems.push({ field: "minAllocationQuantity", code: "MUST_EQUAL_MINIMUM_QUANTITY" });
  }
  return problems;
}

export function submissionProblems(row: OpportunityRow, ruleVersion: string | null = null): Problem[] {
  const problems: Problem[] = [];
  const need = (field: string, value: unknown) => {
    if (value === null || value === undefined || value === "") problems.push({ field, code: "REQUIRED" });
  };
  need("title", row.title);
  need("mode", row.competition_mode);
  need("priceUnit", row.price_unit);
  need("quantityUnit", row.quantity_unit);
  need("minimumQuantity", row.qmin);
  need("quantityStep", row.quantity_step);
  need("basePrice", row.base_price);
  need("priceStep", row.price_step);
  need("priceWeight", row.price_weight);
  need("quantityWeight", row.quantity_weight);
  need("startTime", row.start_time);
  need("endTime", row.end_time);
  if (row.delivery_basis_code && !row.delivery_scope) problems.push({ field: "deliveryScope", code: "REQUIRED" });
  if (problems.length > 0) return problems;

  const qcap = fromNumeric(row.qcap)!;
  const qmin = fromNumeric(row.qmin)!;
  const qstep = fromNumeric(row.quantity_step)!;
  const pstep = fromNumeric(row.price_step)!;
  const onQuantityGrid = (q: Frac) => q.gte(qmin) && q.lte(qcap) && q.sub(qmin).div(qstep).isInteger();

  if (!fromNumeric(row.price_weight)!.add(fromNumeric(row.quantity_weight)!).eq(Frac.HUNDRED)) {
    problems.push({ field: "priceWeight", code: "WEIGHTS_MUST_TOTAL_100" });
  }
  if (qmin.gt(qcap)) problems.push({ field: "minimumQuantity", code: "ABOVE_QUANTITY_CAP" });
  // §2.3: an indivisible offer must cover the whole quantity, so the cap itself must be a valid quantity.
  if (!row.divisible && !onQuantityGrid(qcap)) problems.push({ field: "quantityCap", code: "CAP_OFF_QUANTITY_GRID" });
  // §3.3, §12.3: the organizer's allocation conditions exist only for a divisible opportunity.
  if (!row.divisible) {
    if (row.min_allocation_quantity !== null) problems.push({ field: "minAllocationQuantity", code: "DIVISIBLE_ONLY" });
    if (row.min_total_allocation !== null) problems.push({ field: "minTotalAllocation", code: "DIVISIBLE_ONLY" });
    if (row.max_winner_count !== null) problems.push({ field: "maxWinnerCount", code: "DIVISIBLE_ONLY" });
    if (row.full_completion_required) problems.push({ field: "fullCompletionRequired", code: "DIVISIBLE_ONLY" });
  }
  const maxStep = fromNumeric(row.max_price_step);
  if (maxStep) {
    if (row.competition_mode !== "auction") problems.push({ field: "maxPriceStep", code: "AUCTION_ONLY" });
    else if (!maxStep.div(pstep).isInteger()) problems.push({ field: "maxPriceStep", code: "NOT_A_MULTIPLE_OF_PRICE_STEP" });
  }
  if (row.competition_mode === "tender" && !fromNumeric(row.base_price)!.gt(pstep)) {
    // A tender offer must be below the base and still positive (§5.2).
    problems.push({ field: "priceStep", code: "NO_VALID_PRICE_BELOW_BASE" });
  }
  const minAllocation = fromNumeric(row.min_allocation_quantity);
  if (minAllocation && minAllocation.gt(qcap)) problems.push({ field: "minAllocationQuantity", code: "ABOVE_QUANTITY_CAP" });
  const minTotal = fromNumeric(row.min_total_allocation);
  if (minTotal && minTotal.gt(qcap)) problems.push({ field: "minTotalAllocation", code: "ABOVE_QUANTITY_CAP" });
  problems.push(...quantityStepProblems(row, ruleVersion));

  const start = row.start_time!.getTime();
  const end = row.end_time!.getTime();
  if (end <= start) problems.push({ field: "endTime", code: "END_NOT_AFTER_START" });
  if (row.withdrawal_deadline) {
    // §15.1: the window is announced before the competition and ends before initial selection.
    if (row.withdrawal_deadline.getTime() > end) problems.push({ field: "withdrawalDeadline", code: "AFTER_END" });
  }
  return problems;
}

/**
 * D-231 with TD-022: when a delivery start date is given, the offer window must end at or before
 * 00:00 Asia/Tehran of that date. Response, signature and reserve deadlines are not counted.
 * Returns the boundary when the schedule conflicts, `null` when it does not or no date is given.
 */
export async function deliveryStartConflict(
  db: PoolClient, row: Pick<OpportunityRow, "end_time" | "delivery_start">,
): Promise<{ deliveryStart: string; latestEnd: string } | null> {
  if (row.delivery_start === null || row.end_time === null) return null;
  const found = await query<{ late: boolean; boundary: Date }>(
    `SELECT $1::timestamptz > b.boundary AS late, b.boundary
       FROM (SELECT $2::date::timestamp AT TIME ZONE 'Asia/Tehran' AS boundary) b`,
    [row.end_time.toISOString(), row.delivery_start], db,
  );
  return found[0].late ? { deliveryStart: row.delivery_start, latestEnd: found[0].boundary.toISOString() } : null;
}

/**
 * `Draft` → `Pending approval`. The scheduled start must be at least the configured lead
 * time after this submission moment (Decisions D-022 / D-052).
 */
export async function submitDraft(actor: Actor, id: string, expectedVersion: string) {
  return withTransaction(async (db) => {
    const row = await ownDraft(db, actor, id, expectedVersion);
    // The rule version is bound at publication; the one published now tells the organizer early
    // what publication would refuse. Without a published value only the general rules are checked.
    const rules = await readConfig<unknown>(CONFIG_KEYS.ruleVersion, db);
    const problems = submissionProblems(row, typeof rules?.value === "string" ? rules.value : null);
    // The catalog is read as it is now: this is the moment the template version is bound (D-146).
    const binding = await bindSpecification(db, row);
    problems.push(...binding.problems);
    if (binding.snapshot) problems.push(...(await documentProblems(db, row, binding.snapshot)));
    if (problems.length > 0) throw unprocessable("DRAFT_INCOMPLETE", "The draft cannot be submitted yet", { problems });
    await resetDocumentReviews(db, id);
    await requireAllowedCurrency(db, row.transaction_currency);

    const lead = await requireNumber(CONFIG_KEYS.minStartLeadHours, db, 0);
    const now = await dbNow(db);
    const earliest = now.getTime() + Math.round(lead.value * 3_600_000);
    if (row.start_time!.getTime() < earliest) {
      throw unprocessable("START_TOO_SOON", "The start time is inside the minimum lead time", {
        field: "startTime",
        earliestStart: new Date(earliest).toISOString(),
        leadHours: lead.value,
      });
    }
    const duration = (row.end_time!.getTime() - row.start_time!.getTime()) / 60000;
    // Decision D-158: the duration (end − start, not the lead time) must lie inside the published
    // range, both ends included. Without the range the submission is refused, not waved through.
    const minDuration = await requireNumber(CONFIG_KEYS.minDurationMinutes, db, 1);
    const maxDuration = await requireNumber(CONFIG_KEYS.maxDurationMinutes, db, minDuration.value);
    if (duration < minDuration.value || duration > maxDuration.value) {
      throw unprocessable("DURATION_OUT_OF_RANGE", "The competition duration is outside the permitted range", {
        field: "endTime",
        minMinutes: minDuration.value,
        maxMinutes: maxDuration.value,
      });
    }
    // D-236 items 4 to 7: the whole competition lies inside the operating hours of one platform day.
    // Checked after the duration, which no exception will ever override (D-263 item 5).
    const outside = await operatingHoursProblem(db, row.start_time!, row.end_time!);
    if (outside) {
      const { code: reason, ...details } = outside;
      throw unprocessable(OUTSIDE_OPERATING_HOURS, "The schedule is outside the competition operating hours", { reason, ...details });
    }
    // D-231: the delivery start date is optional; when given, the competition finishes before delivery starts.
    const delivery = await deliveryStartConflict(db, row);
    if (delivery) {
      throw unprocessable("COMPETITION_ENDS_AFTER_DELIVERY_START", "The competition must end before the delivery start date", {
        field: "endTime", ...delivery,
      });
    }
    const next = await transition(
      db, row, "Pending approval",
      { type: "organizer", id: actor.accountId, correlationId: actor.correlationId }, null,
      {
        submitted_at: now.toISOString(),
        template_version_id: binding.template!.templateVersionId,
        specification_snapshot: JSON.stringify(binding.snapshot),
      },
    );
    return ownerView(next);
  });
}
