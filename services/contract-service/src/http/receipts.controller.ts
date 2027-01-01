import { Controller, Get, Header, Headers, HttpCode, Param, Post, Req } from "@nestjs/common";
import { ApiConsumes, ApiCookieAuth, ApiHeader, ApiOperation, ApiParam, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { badRequest } from "../infra/errors";
import { ownReceipts, uploadReceipt } from "../payment/receipt-upload";
import type { PayerReceipt } from "../payment/payment-receipt";
import { ErrorDto } from "./counterparty.dto";

const UPLOAD_TYPES = ["application/pdf", "image/jpeg", "image/png"];
/**
 * Transport ceiling of one upload body: 6 MiB, the same as the Kong route and the public edge of
 * this endpoint. It only bounds memory, since the raw parser holds the body in memory. The
 * decided size of a receipt (5,242,880 bytes) is checked on the received bytes.
 */
export const RECEIPT_TRANSPORT_LIMIT_BYTES = 6 * 1024 * 1024;

/** Reads the three accepted file types as raw bytes; every other body keeps the JSON parser. */
export function useReceiptUploadParser(app: NestExpressApplication): void {
  app.useBodyParser("raw", { type: UPLOAD_TYPES, limit: RECEIPT_TRANSPORT_LIMIT_BYTES });
}

function headerText(value: string | undefined, name: string): string | null {
  if (!value) return null;
  try {
    return decodeURIComponent(value);
  } catch {
    throw badRequest("VALIDATION_FAILED", `${name} must be percent-encoded UTF-8`);
  }
}

/**
 * The payer's receipts of a fee invoice (Decisions D-005, D-300; contract:
 * `Docs/proposals/payment-receipt-routes.md`). Audience: Main, the signed-in liable party of that
 * invoice. Closed until PAYMENT_RECEIPT_ROUTES_ENABLED is "true". A receipt is evidence only:
 * nothing here confirms a payment, and no route of this controller can.
 */
@ApiTags("payments")
@ApiCookieAuth()
@Controller("api/v1/payments/invoices")
export class PaymentReceiptsController {
  @Post(":invoiceId/receipts")
  @HttpCode(201)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    operationId: "uploadPaymentReceipt",
    summary: "Send the receipt of a bank transfer for an own fee invoice",
    description:
      "Audience: Main, a signed-in session with X-Hamsu-CSRF. The body is the file itself (PDF, JPG or PNG, at most 5,242,880 bytes). The same Idempotency-Key with the same file answers the first record. The file passes the shared file check and an antivirus scan before it is stored; without storage or scanner the upload is refused. Confirms nothing.",
  })
  @ApiConsumes("application/pdf", "image/jpeg", "image/png")
  @ApiParam({ name: "invoiceId", format: "uuid" })
  @ApiHeader({ name: "Idempotency-Key", required: true, description: "UUID of this request" })
  @ApiHeader({ name: "X-File-Name", required: true, description: "Percent-encoded file name with its extension" })
  @ApiHeader({ name: "X-Transaction-Reference", required: false, description: "Percent-encoded bank reference, up to 100 characters" })
  @ApiResponse({ status: 201, description: "The receipt as the payer reads it: receiptId, invoiceId, transactionReference, reviewStatus, uploadedAt, rejectionReason" })
  @ApiResponse({ status: 400, type: ErrorDto, description: "VALIDATION_FAILED" })
  @ApiResponse({ status: 401, type: ErrorDto, description: "UNAUTHORIZED: no valid session" })
  @ApiResponse({ status: 403, type: ErrorDto, description: "CSRF_TOKEN_INVALID; SYNTHETIC_ACCOUNT_REQUIRED: only listed test accounts may act here (D-362) and the payer's account is not one now" })
  @ApiResponse({ status: 404, type: ErrorDto, description: "NOT_FOUND: an unknown invoice, an invoice of another party, an account that acts for no party; without a difference" })
  @ApiResponse({ status: 409, type: ErrorDto, description: "INVOICE_NOT_OPEN; REQUEST_ID_REUSED" })
  @ApiResponse({ status: 422, type: ErrorDto, description: "A refusal of the file check (DOCUMENT_TYPE_NOT_ALLOWED, DOCUMENT_TOO_LARGE, ...) or DOCUMENT_INFECTED" })
  @ApiResponse({ status: 503, type: ErrorDto, description: "RECEIPT_ROUTES_NOT_AVAILABLE while closed; RECEIPT_STORAGE_UNAVAILABLE, RECEIPT_SCAN_UNAVAILABLE, RECEIPT_CHECK_UNAVAILABLE, INVOICE_SOURCE_UNAVAILABLE or IDENTITY_UNAVAILABLE when a dependency gives no answer" })
  upload(
    @Headers("cookie") cookie: string | undefined, @Param("invoiceId") invoiceId: string,
    @Headers("idempotency-key") key: string | undefined, @Headers("content-type") contentType: string | undefined,
    @Headers("x-file-name") fileName: string | undefined, @Headers("x-transaction-reference") reference: string | undefined,
    @Req() req: { body?: unknown },
  ): Promise<PayerReceipt> {
    // Anything but one of the three types was not read as bytes: the file check then refuses it as a type.
    const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    return uploadReceipt({
      cookie, invoiceId, requestId: key ?? "",
      file: { bytes, declaredType: contentType ?? "", filename: headerText(fileName, "X-File-Name") ?? "" },
      transactionReference: headerText(reference, "X-Transaction-Reference"),
    });
  }

  @Get(":invoiceId/receipts")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    operationId: "listOwnPaymentReceipts",
    summary: "The receipts the payer sent for an own fee invoice",
    description:
      "Audience: Main, a signed-in session. Each receipt carries its status and, when rejected, one of the standard reasons (a proposed list). Never the internal note, the reviewer, the file or its storage key.",
  })
  @ApiParam({ name: "invoiceId", format: "uuid" })
  @ApiResponse({ status: 200, description: "{ invoiceId, syntheticTest, dueAt, restrictionPaused, feeAccount, upload: { open, reason }, receipts[] }; feeAccount is { text, test } or null: the text in force that says where the fee is paid, shown as plain text and marked as a test when test is true; null means that none is shown. A rejected receipt carries rejectionReasonText { fa, en } or null: the text entered in the Admin panel for its reason; for null, or a language that is null, the page shows the text it carries itself. reason is null, invoice_closed, limit_reached or not_available. syntheticTest marks a test invoice (D-362 item 4). dueAt is the payment deadline of the open debt as the invoice owner states it; null when it states none, while the deadline is not running (restrictionPaused true) and once the debt is closed, so a paid invoice never reads as late. Overdue is never stated: compare dueAt with the server time (D-289). The page states a paused deadline neutrally, without a cause." })
  @ApiResponse({ status: 401, type: ErrorDto, description: "UNAUTHORIZED" })
  @ApiResponse({ status: 404, type: ErrorDto, description: "NOT_FOUND, as for the upload" })
  @ApiResponse({ status: 503, type: ErrorDto, description: "RECEIPT_ROUTES_NOT_AVAILABLE, INVOICE_SOURCE_UNAVAILABLE or IDENTITY_UNAVAILABLE" })
  list(@Headers("cookie") cookie: string | undefined, @Param("invoiceId") invoiceId: string) {
    return ownReceipts({ cookie }, invoiceId);
  }
}
