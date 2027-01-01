import { Body, Controller, Get, Headers, HttpCode, Param, Post, Res } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { HeaderBag } from "@hamsu/shared";
import { authorizeCommand } from "../infra/admin-command";
import { badRequest, notFound, requireUuid } from "../infra/errors";
import { confirmPayment } from "../payment/payment-confirmation";
import { REJECTION_REASONS, reviewerReceipts, reviewReceipt, type ReceiptReviewStatus } from "../payment/payment-receipt";
import { receiptContent } from "../payment/receipt-upload";

type Reply = { status(code: number): Reply; set(headers: Record<string, string>): Reply; end(bytes: Buffer): void };
const OUTCOMES = ["under_review", "accepted_for_confirmation", "rejected"] as const;
const STATUSES = ["uploaded", "under_review", "accepted_for_confirmation", "rejected"] as const;
const field = (body: unknown, name: string): unknown => (body && typeof body === "object" ? (body as Record<string, unknown>)[name] : undefined);
const optionalText = (value: unknown, name: string): string | null => {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw badRequest("VALIDATION_FAILED", `${name} must be text`);
  return value;
};

/**
 * Admin commands on payment evidence (Decisions D-005, D-300; contract:
 * `Docs/proposals/payment-receipt-routes.md`). Internal network only; Kong routes nothing here.
 *
 * Caller: the Admin backend with both tokens of D-161, for the audience `hamsu-contract-command`.
 * The operator is the subject of the operator token; no field of the request can name one. An
 * operator of the Admin realm is never a Main party, and the payer's routes cannot confirm, so
 * nobody confirms their own payment. Withdrawal of a confirmation and reconciliation have no route.
 */
@ApiTags("internal-payments")
@ApiBearerAuth("bearer")
@Controller("internal/finance/payments")
export class InternalPaymentsController {
  @Get("invoices/:invoiceId/receipts")
  @ApiOperation({ operationId: "listInvoiceReceipts", summary: "The receipts of one invoice with their review record (invoice:view)", description: "Audience: internal (hamsu-contract-command). Carries the internal note, the reviewer and how often the same transaction reference occurs. No file content." })
  async receipts(@Headers() headers: HeaderBag, @Param("invoiceId") invoiceId: string) {
    const id = requireUuid(invoiceId, "invoiceId");
    await authorizeCommand(headers, "receipt.view", "read");
    return { invoiceId: id, receipts: await reviewerReceipts(id) };
  }

  @Get("receipts/:receiptId/content")
  @ApiOperation({ operationId: "readReceiptContent", summary: "The stored file of one receipt (invoice:view)", description: "Audience: internal (hamsu-contract-command). Served as a download: never rendered, sniffed or cached. 404 for an unknown receipt; 503 RECEIPT_STORAGE_UNAVAILABLE without storage." })
  async content(@Headers() headers: HeaderBag, @Param("receiptId") receiptId: string, @Res() res: Reply): Promise<void> {
    const id = requireUuid(receiptId, "receiptId");
    await authorizeCommand(headers, "receipt.view", "read");
    const file = await receiptContent(id);
    if (!file) throw notFound("Receipt not found");
    res.status(200).set({
      "Content-Type": file.contentType,
      "Content-Length": String(file.bytes.length),
      "Content-Disposition": `attachment; filename="${file.filename}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cross-Origin-Resource-Policy": "same-origin",
    });
    res.end(file.bytes);
  }

  @Post("receipts/:receiptId/review")
  @HttpCode(200)
  @ApiOperation({ operationId: "reviewReceipt", summary: "Move the review of a receipt (payment:confirm)", description: "Audience: internal (hamsu-contract-command); needs a new operator token. Body: { to: under_review | accepted_for_confirmation | rejected, expectedStatus, note?, reasonCode? }. A rejection needs a note (internal, never shown) and a reasonCode from the proposed standard list (shown to the payer). 409 RECEIPT_REVIEW_CHANGED or RECEIPT_REVIEW_FINAL. Accepting a receipt confirms nothing." })
  async review(@Headers() headers: HeaderBag, @Param("receiptId") receiptId: string, @Body() body: unknown) {
    const id = requireUuid(receiptId, "receiptId");
    const to = field(body, "to");
    const expectedStatus = field(body, "expectedStatus");
    if (!(OUTCOMES as readonly unknown[]).includes(to)) throw badRequest("VALIDATION_FAILED", "to is not valid", { allowed: [...OUTCOMES] });
    if (!(STATUSES as readonly unknown[]).includes(expectedStatus)) throw badRequest("VALIDATION_FAILED", "expectedStatus is not valid", { allowed: [...STATUSES] });
    const note = optionalText(field(body, "note"), "note");
    const reasonCode = optionalText(field(body, "reasonCode"), "reasonCode");
    if (to === "rejected" && !reasonCode) throw badRequest("VALIDATION_FAILED", "A rejection needs a reasonCode", { field: "reasonCode", allowed: [...REJECTION_REASONS] });
    const caller = await authorizeCommand(headers, "receipt.review", "sensitive");
    const reviewStatus = await reviewReceipt({
      receiptId: id, to: to as (typeof OUTCOMES)[number], expectedStatus: expectedStatus as ReceiptReviewStatus, actorId: caller.operatorId, note, reasonCode,
    });
    return { receiptId: id, reviewStatus };
  }

  @Post("invoices/:invoiceId/confirmation")
  @HttpCode(200)
  @ApiOperation({ operationId: "confirmPayment", summary: "Confirm that a fee invoice was fully paid (payment:confirm)", description: "Audience: internal (hamsu-contract-command); needs a new operator token. Body: { requestId, paidAt, justification? }. Amount, currency and liable party are read from the invoice owner; the confirmation time is the service clock. The same requestId answers the first result. 409 INVOICE_ALREADY_CONFIRMED or INVOICE_NOT_CONFIRMABLE; 422 PAYMENT_DATED_IN_FUTURE; 503 INVOICE_SOURCE_UNAVAILABLE. The event is published only while the publisher switch is on." })
  async confirm(@Headers() headers: HeaderBag, @Param("invoiceId") invoiceId: string, @Body() body: unknown) {
    const id = requireUuid(invoiceId, "invoiceId");
    const requestId = requireUuid(field(body, "requestId"), "requestId");
    const paidAt = field(body, "paidAt");
    if (typeof paidAt !== "string") throw badRequest("VALIDATION_FAILED", "paidAt must be an ISO-8601 time with an offset");
    const justification = optionalText(field(body, "justification"), "justification");
    const caller = await authorizeCommand(headers, "payment.confirm", "sensitive");
    const requestHeader = headers["x-request-id"];
    return confirmPayment({
      requestId, invoiceId: id, paidAt, actorId: caller.operatorId, justification,
      correlationId: (Array.isArray(requestHeader) ? requestHeader[0] : requestHeader) ?? null,
    });
  }
}
