import { mustNumeric } from "../domain/decimal";
import { getPool, query, type Db } from "../infra/db";
import { badRequest, notFound } from "../infra/errors";
import { decodeCursor, encodeCursor, parseLimit } from "./queries";

/**
 * The payer's own view of its platform-fee invoices (Decision D-179).
 *
 * The caller's trading party is resolved from identity by the controller and is the only
 * ownership test; nothing the caller sends names a party. Only the fields approved for the
 * payer leave this module: no payment-confirmation identifier, correction identifier,
 * operator, reason, evidence or ledger entry, and nothing of another party. A confirmation
 * is referred to by its position among the invoice's own confirmations.
 */

/** Statuses a payer may filter by. `partially_paid` exists for old records only and is not offered. */
export const PAYER_STATUS_FILTERS = ["issued", "debt_posted", "settled", "voided"] as const;
const UNPAID = new Set(["issued", "debt_posted", "partially_paid"]);
const INVOICE_NUMBER = /^INV-\d{4}-\d{6,}$/;

type Row = {
  invoice_id: string;
  invoice_number: string;
  allocation_id: string;
  opportunity_id: string;
  opportunity_title: string | null;
  liable_side: string;
  fee_basis_amount: string;
  fee_amount_irr: string;
  fee_rate_percent: string;
  tariff_model: string;
  status: string;
  issued_at: Date;
  settled_at: Date | null;
  last_cause: string | null;
  synthetic_test: boolean;
};

// The title is the snapshot taken when the opportunity was published; it is never refreshed.
const SELECT = `
  SELECT i.invoice_id, i.invoice_number, i.allocation_id, i.opportunity_id, co.title AS opportunity_title, i.liable_side,
         i.fee_basis_amount::text, i.fee_amount_irr::text, i.fee_rate_percent::text, i.tariff_model, i.status, i.issued_at,
         i.settled_at, i.synthetic_test,
         (SELECT t.cause FROM invoice_status_transition t WHERE t.invoice_id = i.invoice_id ORDER BY t.transition_seq DESC LIMIT 1) AS last_cause
    FROM invoice i LEFT JOIN competition_opportunity co ON co.opportunity_id = i.opportunity_id`;

const dec = (value: string) => mustNumeric(value).toDecimal();

function view(r: Row) {
  const outstanding = UNPAID.has(r.status);
  return {
    invoiceId: r.invoice_id,
    invoiceNumber: r.invoice_number,
    allocationId: r.allocation_id,
    opportunityId: r.opportunity_id,
    /** Null when no title was recorded at publication; the client then shows the identifier, labelled. */
    opportunityTitle: r.opportunity_title && r.opportunity_title.trim() ? r.opportunity_title : null,
    liableSide: r.liable_side,
    currency: "IRR",
    feeBasisAmount: dec(r.fee_basis_amount),
    feeAmount: dec(r.fee_amount_irr),
    feeRatePercent: dec(r.fee_rate_percent),
    tariffModel: r.tariff_model,
    status: r.status,
    /** A test invoice of a listed test account (D-362 item 4): shown as a test, and no real obligation. */
    syntheticTest: r.synthetic_test === true,
    outstanding,
    // Partial payments are not in use: an unpaid invoice is outstanding in full.
    outstandingAmount: outstanding ? dec(r.fee_amount_irr) : "0",
    issuedAt: r.issued_at.toISOString(),
    settledAt: r.settled_at ? r.settled_at.toISOString() : null,
    /** Set only while the invoice is unpaid because its last payment confirmation was withdrawn. */
    statusNotice: outstanding && r.last_cause === "confirmation_withdrawn" ? "payment_confirmation_withdrawn" : null,
  };
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], name: string): T | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw badRequest("VALIDATION_FAILED", `${name} must be one of: ${allowed.join(", ")}`);
  }
  return value as T;
}

export type InvoiceListOptions = { limit: unknown; cursor: unknown; status?: unknown; outstanding?: unknown; invoiceNumber?: unknown };

/** The caller's own invoices, newest first, with a stable keyset cursor. */
export async function listMyInvoices(partyId: string | null, opts: InvoiceListOptions) {
  const limit = parseLimit(opts.limit);
  const cursor = decodeCursor(opts.cursor);
  const status = oneOf(opts.status, PAYER_STATUS_FILTERS, "status");
  const outstanding = oneOf(opts.outstanding, ["true", "false"] as const, "outstanding");
  let number: string | null = null;
  if (opts.invoiceNumber !== undefined && opts.invoiceNumber !== null && opts.invoiceNumber !== "") {
    number = typeof opts.invoiceNumber === "string" ? opts.invoiceNumber.trim().toUpperCase() : "";
    if (!INVOICE_NUMBER.test(number)) throw badRequest("VALIDATION_FAILED", "invoiceNumber must look like INV-1405-000001");
  }
  const rows = await query<Row>(
    `${SELECT}
      WHERE i.liable_party_id = $1
        AND ($2::timestamptz IS NULL OR (i.issued_at, i.invoice_id) < ($2::timestamptz, $3::uuid))
        AND ($5::text IS NULL OR i.status = $5)
        AND ($6::boolean IS NULL OR (i.status IN ('issued', 'debt_posted', 'partially_paid')) = $6)
        AND ($7::text IS NULL OR i.invoice_number = $7)
      ORDER BY i.issued_at DESC, i.invoice_id DESC LIMIT $4`,
    [partyId, cursor?.at ?? null, cursor?.id ?? null, limit + 1, status, outstanding === null ? null : outstanding === "true", number],
  );
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page.map(view),
    nextCursor: rows.length > limit && last ? encodeCursor(last.issued_at, last.invoice_id) : null,
  };
}

/**
 * One invoice of the caller with its confirmations and status history. An invoice of another
 * party and an invoice that does not exist give the same answer.
 */
export async function getMyInvoice(partyId: string | null, invoiceId: string) {
  // Without a trading party no invoice is the caller's own: the same answer as for another party's invoice.
  if (partyId === null) throw notFound("Invoice not found");
  // One snapshot for the invoice, its confirmations and its history: a withdrawal that commits
  // between the reads cannot produce a record that never existed.
  const client = await getPool().connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    return await readMyInvoice(client, partyId, invoiceId);
  } finally {
    await client.query("ROLLBACK").catch(() => undefined);
    client.release();
  }
}

async function readMyInvoice(db: Db, partyId: string, invoiceId: string) {
  const rows = await query<Row>(`${SELECT} WHERE i.invoice_id = $1 AND i.liable_party_id = $2`, [invoiceId, partyId], db);
  if (!rows[0]) throw notFound("Invoice not found");
  const confirmations = await query<{ payment_confirmation_id: string; paid_at: Date | null; confirmed_at: Date; withdrawn_at: Date | null }>(
    `SELECT s.payment_confirmation_id, s.paid_at, s.confirmed_at, c.withdrawn_at
       FROM invoice_settlement s LEFT JOIN volume_correction c ON c.payment_confirmation_id = s.payment_confirmation_id
      WHERE s.invoice_id = $1 ORDER BY s.confirmed_at, s.recorded_at, s.payment_confirmation_id`,
    [invoiceId],
    db,
  );
  const sequenceOf = new Map(confirmations.map((c, i) => [c.payment_confirmation_id, i + 1]));
  const history = await query<{ previous_status: string; resulting_status: string; cause: string; payment_confirmation_id: string; recorded_at: Date }>(
    `SELECT previous_status, resulting_status, cause, payment_confirmation_id, recorded_at
       FROM invoice_status_transition WHERE invoice_id = $1 ORDER BY transition_seq`,
    [invoiceId],
    db,
  );
  return {
    ...view(rows[0]),
    confirmations: confirmations.map((c, i) => ({
      sequence: i + 1,
      paidAt: c.paid_at ? c.paid_at.toISOString() : null,
      confirmedAt: c.confirmed_at.toISOString(),
      state: c.withdrawn_at ? "withdrawn" : "standing",
      withdrawnAt: c.withdrawn_at ? c.withdrawn_at.toISOString() : null,
    })),
    history: history.map((h) => ({
      previousStatus: h.previous_status,
      resultingStatus: h.resulting_status,
      cause: h.cause,
      confirmationSequence: sequenceOf.get(h.payment_confirmation_id) ?? null,
      recordedAt: h.recorded_at.toISOString(),
    })),
  };
}
