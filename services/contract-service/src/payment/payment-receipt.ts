import { randomUUID } from "crypto";
import { requireTestParty } from "../infra/party-test-standing-port";
import { query, withTransaction } from "../infra/db";
import { badRequest, conflict, notFound, requireUuid } from "../infra/errors";

/**
 * Payment receipts (data-models.md §5.5, fees-invoices-payment.md §6).
 *
 * A receipt is the payer's evidence of a bank transfer and nothing more: it never confirms a
 * payment, never settles an invoice and never clears a debt (Decision D-005). Those need the
 * separate, authorized payment confirmation. Who may submit for an invoice is decided by the
 * caller from the session (`receipt-upload.ts`), never from an identifier it was sent.
 */

export const RECEIPT_REVIEW_STATUSES = ["uploaded", "under_review", "accepted_for_confirmation", "rejected"] as const;
export type ReceiptReviewStatus = (typeof RECEIPT_REVIEW_STATUSES)[number];
type ReviewOutcome = Exclude<ReceiptReviewStatus, "uploaded">;

/**
 * The standard reasons one of which a rejection shows the payer (Decision D-300 item 4). A
 * proposal until the list is confirmed; the texts belong to the clients. The internal note is
 * separate and never shown.
 */
export const REJECTION_REASONS = ["unreadable", "wrong_invoice", "amount_mismatch", "payment_not_found", "duplicate", "other"] as const;
export type RejectionReason = (typeof REJECTION_REASONS)[number];

const REFERENCE_MAX = 100;
const NOTE_MAX = 1000;
const OBJECT_KEY_MAX = 500;

type ReceiptRow = {
  receipt_id: string; invoice_id: string; uploader_party_id: string; object_key: string; transaction_reference: string | null;
  review_status: ReceiptReviewStatus; uploaded_at: Date; request_id: string; reviewed_by_actor_id: string | null; reviewed_at: Date | null; review_note: string | null;
  content_type: string | null; size_bytes: string | null; rejection_reason_code: RejectionReason | null;
};
const COLUMNS = `receipt_id, invoice_id, uploader_party_id, object_key, transaction_reference, review_status, uploaded_at, request_id,
  reviewed_by_actor_id, reviewed_at, review_note, content_type, size_bytes, rejection_reason_code`;

/** What the payer may see of their own receipt: never the reviewer or the internal note. */
export type PayerReceipt = {
  receiptId: string; invoiceId: string; transactionReference: string | null; reviewStatus: ReceiptReviewStatus; uploadedAt: string;
  /** The standard reason of a rejection; null for every other status. A rejection recorded without one reads `other`. */
  rejectionReason: RejectionReason | null;
};
/** What a reviewer sees. The file is reached through the storage owner with `objectKey`, never through this record. */
export type ReviewerReceipt = PayerReceipt & {
  uploaderPartyId: string; objectKey: string; reviewedByActorId: string | null; reviewedAt: string | null; reviewNote: string | null;
  /** Null for a receipt recorded before the file routes existed. */
  contentType: string | null; sizeBytes: number | null;
  /** Every review step in order, so the reviewer who took the receipt into review stays known after the outcome. */
  reviews: { from: ReceiptReviewStatus; to: ReceiptReviewStatus; actorId: string; note: string | null; reviewedAt: string }[];
  /** Other receipts, of any invoice, that state the same transaction reference. Reported, never refused: no rule is documented. */
  sameReferenceCount: number;
};

const payerView = (r: ReceiptRow): PayerReceipt => ({
  receiptId: r.receipt_id, invoiceId: r.invoice_id, transactionReference: r.transaction_reference, reviewStatus: r.review_status, uploadedAt: r.uploaded_at.toISOString(),
  rejectionReason: r.review_status === "rejected" ? r.rejection_reason_code ?? "other" : null,
});

function text(value: unknown, field: string, max: number, required: boolean): string | null {
  if (value === undefined || value === null || value === "") {
    if (required) throw badRequest("VALIDATION_FAILED", `${field} is required`, { field });
    return null;
  }
  // No control character: such text cannot be stored or shown reliably.
  if (typeof value !== "string" || value.trim() === "" || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) {
    throw badRequest("VALIDATION_FAILED", `${field} is not valid`, { field });
  }
  return value.trim();
}

/** The transaction reference as it is stored, or a refusal. For a caller that has to know before it stores a file. */
export const receiptReference = (value: unknown): string | null => text(value, "transactionReference", REFERENCE_MAX, false);

/**
 * Technical limit of receipts per invoice (MasterAgent, 2027-01-01): a bound on stored files, not a
 * payment rule. It also bounds the two lists of one invoice, which are therefore not paged.
 */
export const RECEIPTS_PER_INVOICE = 20;
const limitReached = () => conflict("RECEIPT_LIMIT_REACHED", "This invoice has the largest number of receipts already");

/** What a submission under this request id would meet: the first record, or whether the invoice can take one more. */
export async function receiptSlot(requestId: string, invoiceId: string): Promise<{ known: boolean }> {
  const rows = await query<{ known: boolean; n: string }>(
    "SELECT EXISTS (SELECT 1 FROM payment_receipt WHERE request_id = $1) AS known, (SELECT count(*) FROM payment_receipt WHERE invoice_id = $2)::text AS n",
    [requireUuid(requestId, "requestId"), requireUuid(invoiceId, "invoiceId")],
  );
  if (!rows[0].known && Number(rows[0].n) >= RECEIPTS_PER_INVOICE) throw limitReached();
  return { known: rows[0].known };
}

export type SubmitReceiptInput = {
  requestId: string; invoiceId: string; uploaderPartyId: string; objectKey: string; transactionReference?: string | null;
  /** What the file check established about the stored file. */
  contentType?: string | null; sizeBytes?: number | null;
};

/**
 * Records a submitted receipt. The same `requestId` with the same content answers the first
 * record again; with other content it is refused, so a retry can never store a second receipt.
 */
export async function submitReceipt(input: SubmitReceiptInput, now: () => Date = () => new Date()): Promise<PayerReceipt> {
  const requestId = requireUuid(input.requestId, "requestId");
  const invoiceId = requireUuid(input.invoiceId, "invoiceId");
  const uploader = requireUuid(input.uploaderPartyId, "uploaderPartyId");
  const objectKey = text(input.objectKey, "objectKey", OBJECT_KEY_MAX, true)!;
  const reference = text(input.transactionReference, "transactionReference", REFERENCE_MAX, false);
  return withTransaction(async (db) => {
    // One submission per invoice at a time, so that the limit holds under parallel requests.
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`payment_receipt:${invoiceId}`]);
    const state = await query<{ known: boolean; n: string }>(
      "SELECT EXISTS (SELECT 1 FROM payment_receipt WHERE request_id = $1) AS known, (SELECT count(*) FROM payment_receipt WHERE invoice_id = $2)::text AS n",
      [requestId, invoiceId], db,
    );
    if (!state[0].known && Number(state[0].n) >= RECEIPTS_PER_INVOICE) throw limitReached();
    const inserted = await query<ReceiptRow>(
      `INSERT INTO payment_receipt (receipt_id, invoice_id, uploader_party_id, object_key, transaction_reference, uploaded_at, request_id, content_type, size_bytes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (request_id) DO NOTHING RETURNING ${COLUMNS}`,
      [randomUUID(), invoiceId, uploader, objectKey, reference, now(), requestId, input.contentType ?? null, input.sizeBytes ?? null], db,
    );
    if (inserted[0]) return payerView(inserted[0]);
    const first = (await query<ReceiptRow>(`SELECT ${COLUMNS} FROM payment_receipt WHERE request_id = $1`, [requestId], db))[0];
    const same = first && first.invoice_id === invoiceId && first.uploader_party_id === uploader
      && first.object_key === objectKey && first.transaction_reference === reference;
    if (!same) throw conflict("REQUEST_ID_REUSED", "This request id was used for another receipt");
    return payerView(first);
  });
}

/** The receipts of one invoice, oldest first, as their payer may see them. */
export async function payerReceipts(invoiceId: string): Promise<PayerReceipt[]> {
  const rows = await query<ReceiptRow>(`SELECT ${COLUMNS} FROM payment_receipt WHERE invoice_id = $1 ORDER BY uploaded_at, receipt_id`, [requireUuid(invoiceId, "invoiceId")]);
  return rows.map(payerView);
}

/** The receipts of one invoice for review, with the count of other receipts stating the same transaction reference. */
export async function reviewerReceipts(invoiceId: string): Promise<ReviewerReceipt[]> {
  const rows = await query<ReceiptRow & { same_reference: string }>(
    `SELECT ${COLUMNS.split(",").map((c) => `r.${c.trim()}`).join(", ")},
            (SELECT count(*) FROM payment_receipt o
              WHERE r.transaction_reference IS NOT NULL AND o.transaction_reference = r.transaction_reference AND o.receipt_id <> r.receipt_id)::text AS same_reference
       FROM payment_receipt r WHERE r.invoice_id = $1 ORDER BY r.uploaded_at, r.receipt_id`,
    [requireUuid(invoiceId, "invoiceId")],
  );
  const steps = await query<{ receipt_id: string; from_status: ReceiptReviewStatus; to_status: ReceiptReviewStatus; actor_id: string; note: string | null; reviewed_at: Date }>(
    `SELECT receipt_id, from_status, to_status, actor_id, note, reviewed_at FROM payment_receipt_review
      WHERE receipt_id = ANY($1::uuid[]) ORDER BY reviewed_at, created_at, review_id`,
    [rows.map((r) => r.receipt_id)],
  );
  return rows.map((r) => ({
    reviews: steps.filter((s) => s.receipt_id === r.receipt_id)
      .map((s) => ({ from: s.from_status, to: s.to_status, actorId: s.actor_id, note: s.note, reviewedAt: s.reviewed_at.toISOString() })),
    ...payerView(r), uploaderPartyId: r.uploader_party_id, objectKey: r.object_key, reviewedByActorId: r.reviewed_by_actor_id,
    reviewedAt: r.reviewed_at ? r.reviewed_at.toISOString() : null, reviewNote: r.review_note, sameReferenceCount: Number(r.same_reference),
    contentType: r.content_type, sizeBytes: r.size_bytes === null ? null : Number(r.size_bytes),
  }));
}

export type ReceiptQueueItem = {
  receiptId: string; invoiceId: string; transactionReference: string | null; reviewStatus: ReceiptReviewStatus; uploadedAt: string;
  /** Other receipts, of any invoice and party, that state the same transaction reference. 0 when none does. */
  sameReferenceCount: number;
};
export const RECEIPT_QUEUE_PAGE = 100;

/**
 * The receipts in one review status over all invoices, oldest first: the reviewer's work list.
 * `after` is the last receiptId of the page before. No party, file or note is part of a row.
 */
export async function receiptQueue(input: { reviewStatus: ReceiptReviewStatus; after?: string | null }): Promise<{ items: ReceiptQueueItem[]; nextAfter: string | null }> {
  const after = input.after ? requireUuid(input.after, "after") : null;
  if (after && !(await query("SELECT 1 FROM payment_receipt WHERE receipt_id = $1", [after]))[0]) {
    throw badRequest("VALIDATION_FAILED", "after is not a known receipt", { field: "after" });
  }
  const rows = await query<ReceiptRow & { same_reference: string }>(
    `SELECT ${COLUMNS.split(",").map((c) => `r.${c.trim()}`).join(", ")},
            (SELECT count(*) FROM payment_receipt o
              WHERE r.transaction_reference IS NOT NULL AND o.transaction_reference = r.transaction_reference AND o.receipt_id <> r.receipt_id)::text AS same_reference
       FROM payment_receipt r
      WHERE r.review_status = $1
        AND ($2::uuid IS NULL OR (r.uploaded_at, r.receipt_id) > (SELECT p.uploaded_at, p.receipt_id FROM payment_receipt p WHERE p.receipt_id = $2))
      ORDER BY r.uploaded_at, r.receipt_id LIMIT $3`,
    [input.reviewStatus, after, RECEIPT_QUEUE_PAGE + 1],
  );
  const page = rows.slice(0, RECEIPT_QUEUE_PAGE);
  return {
    items: page.map((r) => ({
      receiptId: r.receipt_id, invoiceId: r.invoice_id, transactionReference: r.transaction_reference, reviewStatus: r.review_status,
      uploadedAt: r.uploaded_at.toISOString(), sameReferenceCount: Number(r.same_reference),
    })),
    nextAfter: rows.length > RECEIPT_QUEUE_PAGE ? page[page.length - 1].receipt_id : null,
  };
}

/** Where the file of one receipt is stored, for the reviewer's download. Null for an unknown receipt. */
export async function receiptFile(receiptId: string): Promise<{ receiptId: string; invoiceId: string; objectKey: string; contentType: string | null } | null> {
  const rows = await query<ReceiptRow>(`SELECT ${COLUMNS} FROM payment_receipt WHERE receipt_id = $1`, [requireUuid(receiptId, "receiptId")]);
  return rows[0] ? { receiptId: rows[0].receipt_id, invoiceId: rows[0].invoice_id, objectKey: rows[0].object_key, contentType: rows[0].content_type } : null;
}

const NEXT: Record<ReceiptReviewStatus, readonly ReviewOutcome[]> = {
  uploaded: ["under_review", "accepted_for_confirmation", "rejected"],
  under_review: ["accepted_for_confirmation", "rejected"],
  accepted_for_confirmation: [],
  rejected: [],
};

/**
 * Moves the review of one receipt forward. `accepted_for_confirmation` is a review finding, not a
 * confirmation: the invoice stays as it is until the authorized confirmation is recorded.
 * `expectedStatus` is the status the reviewer saw; a receipt that moved meanwhile is refused.
 */
export async function reviewReceipt(
  input: { receiptId: string; to: ReviewOutcome; expectedStatus: ReceiptReviewStatus; actorId: string; note?: string | null; reasonCode?: string | null; clientId?: string | null },
  now: () => Date = () => new Date(),
): Promise<ReviewerReceipt["reviewStatus"]> {
  const receiptId = requireUuid(input.receiptId, "receiptId");
  if (!(RECEIPT_REVIEW_STATUSES as readonly string[]).includes(input.to) || (input.to as string) === "uploaded") throw badRequest("VALIDATION_FAILED", "to is not valid", { field: "to" });
  if (!(RECEIPT_REVIEW_STATUSES as readonly string[]).includes(input.expectedStatus)) throw badRequest("VALIDATION_FAILED", "expectedStatus is not valid", { field: "expectedStatus" });
  const actor = text(input.actorId, "actorId", 200, true)!;
  const note = text(input.note, "note", NOTE_MAX, input.to === "rejected");
  // The standard reason belongs to a rejection only. The routes require it; the record accepts a rejection without one.
  const reason = input.reasonCode === undefined || input.reasonCode === null || input.reasonCode === "" ? null : input.reasonCode;
  if (reason !== null && (input.to !== "rejected" || !(REJECTION_REASONS as readonly string[]).includes(reason))) {
    throw badRequest("VALIDATION_FAILED", "reasonCode is not valid", { field: "reasonCode", allowed: [...REJECTION_REASONS] });
  }
  // D-362: where only test accounts may act, only the receipt of a party identity reports as one now is decided.
  // Asked before the row is locked: the uploader of a receipt never changes, and identity is not called inside the lock.
  const uploader = (await query<{ uploader_party_id: string }>("SELECT uploader_party_id FROM payment_receipt WHERE receipt_id = $1", [receiptId]))[0];
  if (!uploader) throw notFound("Receipt not found");
  await requireTestParty(uploader.uploader_party_id);
  return withTransaction(async (db) => {
    const row = (await query<ReceiptRow>(`SELECT ${COLUMNS} FROM payment_receipt WHERE receipt_id = $1 FOR UPDATE`, [receiptId], db))[0];
    if (!row) throw notFound("Receipt not found");
    if (row.review_status !== input.expectedStatus) throw conflict("RECEIPT_REVIEW_CHANGED", "The receipt's review has changed", { reviewStatus: row.review_status });
    // An outcome is final. A step that is merely not the next one (under review again) is a different answer.
    if (NEXT[row.review_status].length === 0) throw conflict("RECEIPT_REVIEW_FINAL", "The review of this receipt is already decided", { reviewStatus: row.review_status });
    if (!NEXT[row.review_status].includes(input.to)) throw conflict("RECEIPT_REVIEW_STEP_NOT_ALLOWED", "This review step is not possible from the current status", { reviewStatus: row.review_status });
    const at = now();
    await query(
      "UPDATE payment_receipt SET review_status = $2, reviewed_by_actor_id = $3, reviewed_at = $4, review_note = $5, rejection_reason_code = $6 WHERE receipt_id = $1",
      [receiptId, input.to, actor, at, note, reason], db,
    );
    // The row above keeps only the last step; the history keeps every one.
    await query(
      "INSERT INTO payment_receipt_review (review_id, receipt_id, from_status, to_status, actor_id, note, reviewed_at, rejection_reason_code, client_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
      [randomUUID(), receiptId, row.review_status, input.to, actor, note, at, reason, input.clientId ?? null], db,
    );
    return input.to;
  });
}
