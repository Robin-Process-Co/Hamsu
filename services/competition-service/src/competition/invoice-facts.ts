import { query } from "../infra/db";

/**
 * The facts of one fee invoice as the facts read answers them (`invoice-facts-internal.controller.ts`).
 *
 * The deadline belongs to the fee debt of the invoice (D-289) and is stated only while it runs:
 * `due_at` is null when no debt is recorded, when the debt is closed (a settled debt keeps its
 * deadline in the record, and a paid invoice must not read as late) and while the restriction is
 * paused (the record may keep a time for a paused debt; that time is not running and is not a
 * deadline). `restriction_paused` is stated for an open debt only.
 */
export type InvoiceFactsRow = {
  invoice_id: string; invoice_number: string; allocation_id: string; liable_party_id: string; amount: string; currency: string;
  status: string; synthetic_test: boolean; due_at: Date | null; restriction_paused: boolean | null;
};

export async function readInvoiceFacts(invoiceId: string): Promise<InvoiceFactsRow | null> {
  const rows = await query<InvoiceFactsRow>(
    `SELECT i.invoice_id, i.invoice_number, i.allocation_id, i.liable_party_id, i.fee_amount_irr::text AS amount, i.currency, i.status, i.synthetic_test,
            CASE WHEN d.closed_as IS NULL AND NOT d.restriction_paused THEN d.due_at END AS due_at,
            CASE WHEN d.closed_as IS NULL THEN d.restriction_paused END AS restriction_paused
       FROM invoice i LEFT JOIN fee_debt d ON d.allocation_id = i.allocation_id AND d.liable_side = i.liable_side
      WHERE i.invoice_id = $1`,
    [invoiceId],
  );
  return rows[0] ?? null;
}
