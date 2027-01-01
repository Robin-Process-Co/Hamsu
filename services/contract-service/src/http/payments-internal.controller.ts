import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Res } from "@nestjs/common";
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiProperty, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { HeaderBag } from "@hamsu/shared";
import { authorizeCommand } from "../infra/admin-command";
import { badRequest, notFound, requireUuid } from "../infra/errors";
import { confirmPayment, parseInstant } from "../payment/payment-confirmation";
import { receiptQueue, REJECTION_REASONS, reviewerReceipts, reviewReceipt, type ReceiptReviewStatus } from "../payment/payment-receipt";
import { receiptContent } from "../payment/receipt-upload";
import { invoicePaymentState } from "../payment/payment-records";
import { shownReasonTexts } from "../payment/rejection-reason-text";

type Reply = { status(code: number): Reply; set(headers: Record<string, string>): Reply; end(bytes: Buffer): void };
const OUTCOMES = ["under_review", "accepted_for_confirmation", "rejected"] as const;
const STATUSES = ["uploaded", "under_review", "accepted_for_confirmation", "rejected"] as const;
const field = (body: unknown, name: string): unknown => (body && typeof body === "object" ? (body as Record<string, unknown>)[name] : undefined);
const optionalText = (value: unknown, name: string, max = 1000): string | null => {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.trim() === "" || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) {
    throw badRequest("VALIDATION_FAILED", `${name} is not valid`, { field: name });
  }
  return value.trim();
};

/** The answer of `readInvoicePaymentState`, described for OpenAPI; the values come from `invoicePaymentState`. */
export class PaymentStateInvoiceDto {
  @ApiProperty({ type: String, nullable: true, example: "INV-1405-000001", description: "The invoice number as its owner states it; null when it states none." })
  number!: string | null;
  @ApiProperty({ description: "The status as the owner states it at this moment, for example issued, settled, voided." })
  status!: string;
  @ApiProperty({ description: "Exact decimal as text." })
  amount!: string;
  @ApiProperty({ example: "IRR" })
  currency!: string;
  @ApiProperty({ description: "true: a test invoice (D-362 item 4)." })
  syntheticTest!: boolean;
  @ApiProperty({ type: String, format: "date-time", nullable: true, description: "The payment deadline of the open, running debt; null when none is stated, while it is paused and once the debt is closed." })
  dueAt!: string | null;
}
export class PaymentStateConfirmationDto {
  @ApiProperty({ description: "Order of recording, from 1. No identifier, reason, evidence or operator is stated (D-179)." })
  position!: number;
  @ApiProperty({ format: "date-time" })
  paidAt!: string;
  @ApiProperty({ format: "date-time" })
  confirmedAt!: string;
  @ApiProperty({ description: "Exact decimal as text." })
  amount!: string;
  @ApiProperty()
  currency!: string;
  @ApiProperty({ type: Boolean, nullable: true, description: "Whether the event of this confirmation left the outbox; null when that cannot be said." })
  eventPublished!: boolean | null;
  @ApiProperty({ type: String, format: "date-time", nullable: true })
  withdrawnAt!: string | null;
  @ApiProperty({ type: Boolean, nullable: true, description: "null for a confirmation that was not withdrawn." })
  withdrawalEventPublished!: boolean | null;
}
export class InvoicePaymentStateDto {
  @ApiProperty({ format: "uuid" })
  invoiceId!: string;
  @ApiProperty({ type: PaymentStateInvoiceDto })
  invoice!: PaymentStateInvoiceDto;
  @ApiProperty({ type: [PaymentStateConfirmationDto] })
  confirmations!: PaymentStateConfirmationDto[];
  @ApiProperty({ description: "A confirmation that was not withdrawn exists here." })
  confirmationInForce!: boolean;
  @ApiProperty({ enum: ["consistent", "confirmation_not_applied", "withdrawal_not_applied", "settled_without_confirmation", "settled_unverified_after_withdrawal", "confirmation_on_voided_invoice"] })
  state!: string;
}

/**
 * Admin commands on payment evidence (Decisions D-005, D-300; contract:
 * `Docs/proposals/payment-receipt-routes.md`). Internal network only; Kong routes nothing here.
 *
 * Caller: the Admin backend with both tokens of D-161: the audience `hamsu-contract-finance-read`
 * for the reads and `hamsu-contract-command` for the commands.
 * The operator is the subject of the operator token; no field of the request can name one. An
 * operator of the Admin realm is never a Main party, and the payer's routes cannot confirm, so
 * nobody confirms their own payment. Withdrawal of a confirmation and the reconciliation of a
 * period have no route; the comparison of one invoice with its payment record is a read.
 */
@ApiTags("internal-payments")
@ApiBearerAuth("bearer")
@Controller("internal/finance/payments")
export class InternalPaymentsController {
  @Get("receipts")
  @ApiOperation({ operationId: "listReceiptsForReview", summary: "The receipts in one review status over all invoices, oldest first (invoice:view)", description: "Audience: internal (hamsu-contract-finance-read). Query: reviewStatus (uploaded by default), after (the last receiptId of the page before). 200 { items[], nextAfter }; at most 100 items. Each item: receiptId, invoiceId, transactionReference, reviewStatus, uploadedAt, sameReferenceCount. No party, file or note." })
  async queue(@Headers() headers: HeaderBag, @Query("reviewStatus") reviewStatus?: string, @Query("after") after?: string) {
    const status = reviewStatus === undefined || reviewStatus === "" ? "uploaded" : reviewStatus;
    if (!(STATUSES as readonly string[]).includes(status)) throw badRequest("VALIDATION_FAILED", "reviewStatus is not valid", { allowed: [...STATUSES] });
    const from = after === undefined || after === "" ? null : requireUuid(after, "after");
    await authorizeCommand(headers, "receipt.view", "read");
    return receiptQueue({ reviewStatus: status as ReceiptReviewStatus, after: from });
  }

  @Get("invoices/:invoiceId/receipts")
  @ApiOperation({ operationId: "listInvoiceReceipts", summary: "The receipts of one invoice with their review record (invoice:view)", description: "Audience: internal (hamsu-contract-finance-read). Carries the internal note, the reviewer and sameReferenceCount: how many other receipts, of any invoice and party, state the same transaction reference. No file content and no storage key. rejectionReasonTexts is { [code]: { fa, en } } for the reasons with a text entered in the Admin panel (the text a payer is shown; a null language and an absent code mean the page's own text)." })
  async receipts(@Headers() headers: HeaderBag, @Param("invoiceId") invoiceId: string) {
    const id = requireUuid(invoiceId, "invoiceId");
    await authorizeCommand(headers, "receipt.view", "read");
    // The storage key stays in the service: the file is read through the content route.
    // The entered texts of the rejection reasons in force, so the operator sees what the payer will read for a
    // reason. Only the texts a payer is shown: no version, no author. A reason without an entry is absent, and the
    // page shows its own text for it.
    const rejectionReasonTexts = Object.fromEntries(await shownReasonTexts());
    return { invoiceId: id, receipts: (await reviewerReceipts(id)).map(({ objectKey: _objectKey, ...receipt }) => receipt), rejectionReasonTexts };
  }

  @Get("invoices/:invoiceId/payment-state")
  @ApiOperation({ operationId: "readInvoicePaymentState", summary: "One invoice for an operator: number, amount, status, and whether its payment record agrees with its owner (invoice:view)", description: "Audience: internal (hamsu-contract-finance-read). 200 { invoiceId, invoice { number, status, amount, currency, syntheticTest, dueAt }, confirmations[], confirmationInForce, state }; the invoice is what its owner states at that moment, and the two reads are not one snapshot: read again before acting. Never cached. state is consistent, confirmation_not_applied, withdrawal_not_applied, settled_without_confirmation, settled_unverified_after_withdrawal or confirmation_on_voided_invoice. A confirmation is referred to by its position and carries paidAt, confirmedAt, amount, currency, eventPublished, withdrawnAt and withdrawalEventPublished: no identifier, reason, evidence, justification or operator. It changes and sends nothing. 404 when the owner knows no such invoice; 503 INVOICE_SOURCE_UNAVAILABLE when the owner cannot be read: never answered as consistent then." })
  @ApiOkResponse({ type: InvoicePaymentStateDto, description: "The invoice at its owner and the confirmations recorded here, read at this moment and not as one snapshot: read again before acting." })
  @ApiResponse({ status: 400, description: "VALIDATION_FAILED: invoiceId is not a UUID" })
  @ApiResponse({ status: 401, description: "COMMAND_AUTH_REQUIRED or OPERATOR_TOKEN_INVALID: no valid client token or operator token for the read audience" })
  @ApiResponse({ status: 403, description: "PERMISSION_KEY_NOT_APPROVED or COMMAND_CLIENT_REJECTED: the call was not authorized with invoice:view, or the client is not a read client of this API" })
  @ApiResponse({ status: 404, description: "NOT_FOUND: the owner knows no such invoice" })
  @ApiResponse({ status: 503, description: "ADMIN_COMMAND_UNCONFIGURED while the read client is not configured; INVOICE_SOURCE_UNAVAILABLE when the owner of the invoice cannot be read: nothing is answered as consistent without it" })
  async paymentState(@Headers() headers: HeaderBag, @Param("invoiceId") invoiceId: string, @Res({ passthrough: true }) res: Reply) {
    const id = requireUuid(invoiceId, "invoiceId");
    await authorizeCommand(headers, "invoice.payment_state", "read");
    res.set({ "Cache-Control": "private, no-store" });
    return invoicePaymentState(id);
  }

  @Get("receipts/:receiptId/content")
  @ApiOperation({ operationId: "readReceiptContent", summary: "The stored file of one receipt (invoice:view)", description: "Audience: internal (hamsu-contract-finance-read). Served as a download: never rendered, sniffed or cached. 404 for an unknown receipt; 503 RECEIPT_STORAGE_UNAVAILABLE without storage." })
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
  @ApiResponse({ status: 403, description: "SYNTHETIC_ACCOUNT_REQUIRED: only listed test accounts may act here (D-362) and the party that sent the receipt is not one now. The operator token was used: a retry needs a new one." })
  @ApiResponse({ status: 503, description: "SYNTHETIC_STANDING_UNAVAILABLE: identity could not be read. The operator token was used: a retry needs a new one." })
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
      receiptId: id, to: to as (typeof OUTCOMES)[number], expectedStatus: expectedStatus as ReceiptReviewStatus, actorId: caller.operatorId, note, reasonCode, clientId: caller.clientId,
    });
    return { receiptId: id, reviewStatus };
  }

  @ApiResponse({ status: 403, description: "SYNTHETIC_ACCOUNT_REQUIRED: only listed test accounts may act here (D-362) and the party of this invoice is not reported as one now" })
  @ApiResponse({ status: 503, description: "SYNTHETIC_STANDING_UNAVAILABLE: whether that party is a listed test account cannot be read now" })
  @Post("invoices/:invoiceId/confirmation")
  @HttpCode(200)
  @ApiOperation({ operationId: "confirmPayment", summary: "Confirm that a fee invoice was fully paid (payment:confirm)", description: "Audience: internal (hamsu-contract-command); needs a new operator token. Body: { requestId, paidAt, evidenceReference, justification? }; evidenceReference says where the bank evidence is kept (up to 500 characters). Amount, currency and liable party are read from the invoice owner; the confirmation time is the service clock. The same requestId with the same statement answers the first result; with another invoice, payment time, evidence reference, justification or operator it is 409 REQUEST_ID_REUSED. 409 INVOICE_ALREADY_CONFIRMED or INVOICE_NOT_CONFIRMABLE; 422 PAYMENT_DATED_IN_FUTURE; 503 INVOICE_SOURCE_UNAVAILABLE. The event is published only while the publisher switch is on." })
  async confirm(@Headers() headers: HeaderBag, @Param("invoiceId") invoiceId: string, @Body() body: unknown) {
    // The body is checked before the tokens, so that a malformed command does not use up the operator token.
    // What only the invoice owner or the clock can decide (a payment dated in the future, an invoice that
    // cannot be confirmed) is refused after them, and that command has used its token.
    const id = requireUuid(invoiceId, "invoiceId");
    const requestId = requireUuid(field(body, "requestId"), "requestId");
    const paidAt = field(body, "paidAt");
    if (typeof paidAt !== "string" || !parseInstant(paidAt)) throw badRequest("VALIDATION_FAILED", "paidAt must be an ISO-8601 time with an offset", { field: "paidAt" });
    const justification = optionalText(field(body, "justification"), "justification");
    // Reconciliation against the funds received comes before a confirmation (D-005): the command names where that evidence is kept.
    const evidenceReference = optionalText(field(body, "evidenceReference"), "evidenceReference", 500);
    if (!evidenceReference) throw badRequest("VALIDATION_FAILED", "evidenceReference is required", { field: "evidenceReference" });
    const caller = await authorizeCommand(headers, "payment.confirm", "sensitive");
    const requestHeader = headers["x-request-id"];
    return confirmPayment({
      requestId, invoiceId: id, paidAt, actorId: caller.operatorId, justification, evidenceReference, clientId: caller.clientId,
      correlationId: (Array.isArray(requestHeader) ? requestHeader[0] : requestHeader) ?? null,
    });
  }
}
