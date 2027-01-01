import { createHash } from "crypto";
import { checkFile, FileCheckUnavailable, FileRefused, FILE_REFUSALS, type CheckedFile, type SentFile } from "@hamsu/shared";
import { conflict, forbidden, notFound, requireUuid, unavailable, unprocessable } from "../infra/errors";
import { identityPort } from "../infra/identity";
import { SYNTHETIC_ACCOUNT_REQUIRED, syntheticOnly } from "../infra/synthetic-only";
import { receiptScanner, receiptStorage } from "../infra/receipt-storage";
import { receiptRoutesEnabled } from "../infra/receipt-switches";
import { invoiceFacts, type InvoiceFacts } from "./payment-confirmation";
import { shownReasonTexts, type ShownReasonText } from "./rejection-reason-text";
import { payerReceipts, receiptFile, receiptReference, receiptSlot, RECEIPTS_PER_INVOICE, submitReceipt, type PayerReceipt } from "./payment-receipt";

/**
 * The payer's side of a payment receipt (Decisions D-005, D-300): the liable party of a fee
 * invoice sends the receipt of its bank transfer and reads its own receipts.
 *
 * - Who asks comes from the session and the acting party identity reports for it (D-172). The
 *   invoice and its liable party come from the invoice owner at that moment. Nothing the caller
 *   states is read as an authority.
 * - An invoice of another party, an unknown invoice and an account that acts for no party are the
 *   same 404.
 * - A file passes the shared file check and a clean scan before it is stored. Without storage or
 *   without a scanner every upload is refused; there is no "not scanned" state.
 * - A receipt is evidence only. Nothing here confirms a payment, changes an invoice or writes an event.
 */

/** Decided size of one receipt, as for support files (architecture.md §8.2). */
export const RECEIPT_MAX_BYTES = 5_242_880;
/** Invoice states in which a receipt is still taken. */
const OPEN_INVOICE_STATUS = new Set(["issued", "debt_posted", "partially_paid"]);

type FileCheck = (file: SentFile) => Promise<CheckedFile>;
const sharedCheck: FileCheck = (file) => checkFile("receipt", file, RECEIPT_MAX_BYTES);
let fileCheck: FileCheck = sharedCheck;
/** Replaces the file check in tests; `null` returns to the shared check. */
export function setReceiptFileCheck(next: FileCheck | null): void {
  fileCheck = next ?? sharedCheck;
}

const closed = () => unavailable("RECEIPT_ROUTES_NOT_AVAILABLE", "Receipts cannot be sent or read now");

/**
 * The invoice, only when the session's acting party is its liable party. For a command (`sending`), where only
 * test accounts may act (D-362) the account must also be a listed one now; asked after the ownership, so
 * that nobody learns from the refusal whether an invoice of another party exists.
 */
async function ownInvoice(headers: { cookie?: string }, invoiceId: string, sending = false): Promise<{ invoice: InvoiceFacts; partyId: string; maySend: boolean }> {
  if (!receiptRoutesEnabled()) throw closed();
  const { userAccountId } = await identityPort().resolveSession(headers);
  const id = requireUuid(invoiceId, "invoiceId");
  const { partyId, syntheticTest } = await identityPort().acting(userAccountId);
  const invoice = partyId ? await invoiceFacts(id) : null;
  if (!partyId || !invoice || invoice.invoiceId !== id.toLowerCase() || invoice.liablePartyId !== partyId) throw notFound("Invoice not found");
  const maySend = !syntheticOnly() || syntheticTest === true;
  if (sending && !maySend) throw forbidden(SYNTHETIC_ACCOUNT_REQUIRED, "Only listed test accounts can act here");
  return { invoice, partyId, maySend };
}

export type UploadReceiptInput = {
  cookie?: string; invoiceId: string;
  /** The Idempotency-Key of the request: the same key with the same file answers the first record. */
  requestId: string;
  file: SentFile; transactionReference?: string | null;
};

export async function uploadReceipt(input: UploadReceiptInput): Promise<PayerReceipt> {
  const { invoice, partyId } = await ownInvoice({ cookie: input.cookie }, input.invoiceId, true);
  // Everything the request states is checked before the file is looked at or kept.
  const requestId = requireUuid(input.requestId, "Idempotency-Key");
  const transactionReference = receiptReference(input.transactionReference);
  const { known } = await receiptSlot(requestId, invoice.invoiceId);
  // A repeated request is answered with its first record, also after the invoice closed.
  if (!known && !OPEN_INVOICE_STATUS.has(invoice.status)) {
    throw conflict("INVOICE_NOT_OPEN", "This invoice takes no receipt any more", { status: invoice.status });
  }
  // Both are needed before a byte is read: nothing is kept unscanned or outside the private store.
  const storage = receiptStorage();
  const scanner = receiptScanner();

  let checked: CheckedFile;
  try {
    checked = await fileCheck(input.file);
  } catch (err) {
    if (err instanceof FileRefused) throw unprocessable(err.code, FILE_REFUSALS[err.code]);
    if (err instanceof FileCheckUnavailable) throw unavailable("RECEIPT_CHECK_UNAVAILABLE", "The file cannot be checked now");
    throw err;
  }
  let clean: boolean;
  try {
    clean = (await scanner.scan(checked.bytes)).clean;
  } catch {
    throw unavailable("RECEIPT_SCAN_UNAVAILABLE", "Receipts cannot be scanned now");
  }
  if (!clean) throw unprocessable("DOCUMENT_INFECTED", "The file was refused by the antivirus scan");

  // The key names the content, so a repeated request never replaces the file of the first one,
  // and the same request id with another file is refused by the record below.
  const digest = createHash("sha256").update(checked.bytes).digest("hex");
  const objectKey = `receipts/${invoice.invoiceId}/${requestId.toLowerCase()}-${digest}`;
  if (!known) {
    try {
      await storage.put(objectKey, checked.bytes, checked.contentType);
    } catch {
      throw unavailable("RECEIPT_STORAGE_UNAVAILABLE", "Receipt storage is not available");
    }
  }
  return submitReceipt({
    requestId, invoiceId: invoice.invoiceId, uploaderPartyId: partyId, objectKey,
    transactionReference, contentType: checked.contentType, sizeBytes: checked.bytes.length,
  });
}

/** Whether a receipt can be sent for this invoice now, so that a page need not offer a form that will be refused. */
export type UploadState = { open: boolean; reason: null | "invoice_closed" | "limit_reached" | "not_available" };

function uploadState(invoice: InvoiceFacts, receipts: number, maySend: boolean): UploadState {
  if (!OPEN_INVOICE_STATUS.has(invoice.status)) return { open: false, reason: "invoice_closed" };
  // An account whose upload would be refused (D-362) is not offered the form; the page needs no reason of its own for it.
  if (!maySend) return { open: false, reason: "not_available" };
  if (receipts >= RECEIPTS_PER_INVOICE) return { open: false, reason: "limit_reached" };
  try {
    receiptStorage();
    receiptScanner();
  } catch {
    return { open: false, reason: "not_available" };
  }
  return { open: true, reason: null };
}

/** The payer's own receipts of one invoice: status and standard rejection reason, never a note, reviewer or storage key. */
export async function ownReceipts(headers: { cookie?: string }, invoiceId: string): Promise<{
  invoiceId: string; syntheticTest: boolean; dueAt: string | null; restrictionPaused: boolean | null; feeAccount: { text: string; test: boolean } | null; upload: UploadState;
  receipts: Array<PayerReceipt & { rejectionReasonText: ShownReasonText | null }>;
}> {
  const { invoice, maySend } = await ownInvoice(headers, invoiceId);
  const receipts = await payerReceipts(invoice.invoiceId);
  // The entered text of a rejection's reason, per language; null: the page shows the text it carries.
  const texts = receipts.some((r) => r.rejectionReason !== null) ? await shownReasonTexts() : null;
  return {
    invoiceId: invoice.invoiceId,
    // A test invoice is shown as a test (D-362 item 4). The deadline is the owner's; overdue is never stated:
    // the page compares dueAt with the server time it has (D-289).
    syntheticTest: invoice.syntheticTest === true, dueAt: invoice.dueAt ?? null, restrictionPaused: invoice.restrictionPaused ?? null,
    // Where to pay, as the invoice owner states it; null: nothing is shown and nothing is invented.
    feeAccount: invoice.feeAccountText ?? null,
    upload: uploadState(invoice, receipts.length, maySend),
    receipts: receipts.map((r) => ({ ...r, rejectionReasonText: r.rejectionReason === null ? null : texts?.get(r.rejectionReason) ?? null })),
  };
}

export type ReceiptContent = { bytes: Buffer; contentType: string; filename: string };

/** The stored file of one receipt, for the reviewer. Null for an unknown receipt. */
export async function receiptContent(receiptId: string): Promise<ReceiptContent | null> {
  const file = await receiptFile(receiptId);
  if (!file) return null;
  // A receipt recorded before the file routes has no known type and is not served.
  if (!file.contentType) throw conflict("RECEIPT_FILE_NOT_AVAILABLE", "This receipt has no file that can be served");
  let bytes: Buffer;
  try {
    bytes = await receiptStorage().get(file.objectKey);
  } catch (err) {
    if ((err as { code?: string }).code === "RECEIPT_STORAGE_UNAVAILABLE") throw err;
    throw unavailable("RECEIPT_STORAGE_UNAVAILABLE", "Receipt storage is not available");
  }
  const extension = file.contentType === "application/pdf" ? "pdf" : file.contentType === "image/png" ? "png" : "jpg";
  return { bytes, contentType: file.contentType, filename: `receipt-${file.receiptId.slice(0, 8)}.${extension}` };
}
