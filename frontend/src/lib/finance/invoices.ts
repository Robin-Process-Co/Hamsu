/** What the invoice pages say about a state. A value the pages do not know gets a neutral text, never a guess. */

type Said = { key: string; tone: "neutral" | "info" | "success" | "warning" | "error" };

const INVOICE: Record<string, Said> = {
  issued: { key: "issued", tone: "info" },
  debt_posted: { key: "debt_posted", tone: "warning" },
  partially_paid: { key: "partially_paid", tone: "neutral" },
  settled: { key: "settled", tone: "success" },
  voided: { key: "voided", tone: "neutral" },
};

export const invoiceState = (invoice: { status: string; statusNotice?: string | null }): Said =>
  invoice.statusNotice === "payment_confirmation_withdrawn"
    ? { key: "withdrawn", tone: "warning" }
    : INVOICE[invoice.status] ?? { key: "unknown", tone: "neutral" };

const RECEIPT: Record<string, Said> = {
  uploaded: { key: "uploaded", tone: "info" },
  under_review: { key: "under_review", tone: "info" },
  // Not "success": an accepted receipt is not a confirmed payment.
  accepted_for_confirmation: { key: "accepted_for_confirmation", tone: "info" },
  rejected: { key: "rejected", tone: "error" },
};

export const receiptState = (status: string): Said => RECEIPT[status] ?? { key: "unknown", tone: "neutral" };

const REJECTIONS = ["unreadable", "wrong_invoice", "amount_mismatch", "payment_not_found", "duplicate"];

/** The standard reason the payer is told. The list is a proposal, so any other value has the neutral text. */
export const rejectionKey = (reason: string | null): string => (reason !== null && REJECTIONS.includes(reason) ? reason : "other");

const CLOSED = ["invoice_closed", "limit_reached", "not_available"];

/** Why no receipt can be sent now. */
export const closedKey = (reason: string | null): string => (reason !== null && CLOSED.includes(reason) ? reason : "not_available");

export const RECEIPT_MAX_BYTES = 5_242_880;
export const REFERENCE_MAX_LENGTH = 100;

export const fileProblem = (file: { size: number }, contentType: string | null): "type" | "size" | "empty" | null =>
  contentType === null ? "type" : file.size === 0 ? "empty" : file.size > RECEIPT_MAX_BYTES ? "size" : null;

/** Answers of the service that it gives before anything is recorded, although their status is 503. */
const NOT_RECORDED = [
  "RECEIPT_ROUTES_NOT_AVAILABLE", "RECEIPT_STORAGE_UNAVAILABLE", "RECEIPT_SCAN_UNAVAILABLE", "RECEIPT_CHECK_UNAVAILABLE",
  "INVOICE_SOURCE_UNAVAILABLE", "IDENTITY_UNAVAILABLE",
];

/** Whether nobody can tell from this failure if the receipt was recorded. */
export const receiptUnknown = (error: { code: string; status: number }): boolean =>
  error.code === "NETWORK" || (error.status >= 500 && !NOT_RECORDED.includes(error.code));
