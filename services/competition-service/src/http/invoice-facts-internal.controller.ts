import { Controller, Get, Header, Headers, Param } from "@nestjs/common";
import { shownFeeAccountText } from "../competition/fee-account-text";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { getPool } from "../infra/db";
import { notFound, requireUuid } from "../infra/errors";
import { requireServiceCaller } from "../infra/service-caller";

/**
 * The facts of one fee invoice for the service that records payment evidence and payment
 * confirmation, contract-service (Decision D-005; contract: `Docs/proposals/payment-receipt-routes.md` §5).
 * Internal network only; Kong routes nothing here.
 *
 * A service read, not a party's and not an operator's: the caller is a listed client of the service
 * realm with a token for the audience `hamsu-competition-invoice-read`. Closed for everyone until the
 * four settings are given. It is asked at request time, so the answer is the state of that moment.
 * It carries what a confirmation is recorded with and nothing else: no rate, no tariff, no number,
 * no name. It changes nothing and activates no financial operation.
 */
@ApiTags("internal-finance")
@ApiBearerAuth("bearer")
@Controller("internal/finance/invoices")
export class InternalInvoiceFactsController {
  @Get(":invoiceId/facts")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    operationId: "invoiceFacts",
    summary: "Allocation, liable party, amount, currency and status of one fee invoice",
    description:
      "Audience: internal, service caller (audience hamsu-competition-invoice-read). 200 { invoice_id, invoice_number, allocation_id, liable_party_id, amount, currency, status, synthetic_test, due_at, restriction_paused, fee_account_text }; fee_account_text is { text, test } or null: the text in force that tells the payer where the fee is paid, only for an invoice that is not settled or voided; invoice_number is the internal reference of D-180, never a credential; amount is a decimal string; synthetic_test is true for a test invoice (D-362 item 4). due_at is the payment deadline of the fee debt of this invoice as an ISO-8601 time, null while no debt is recorded, its restriction is paused or the debt is closed (a settled debt keeps its deadline in the record, and a paid invoice must not read as late); restriction_paused says that the deadline of an open debt is not running, null without an open debt. Whether it is overdue is never stated: the reader compares due_at with its clock (D-289). 404 for an unknown id. 503 SERVICE_CALLER_UNCONFIGURED while the settings are missing.",
  })
  async facts(@Headers("authorization") authorization: string | undefined, @Param("invoiceId") invoiceId: string) {
    await requireServiceCaller(
      {
        issuer: process.env.COMPETITION_INVOICE_READ_OIDC_ISSUER, jwksUrl: process.env.COMPETITION_INVOICE_READ_JWKS_URL,
        audience: process.env.COMPETITION_INVOICE_READ_AUDIENCE, clients: process.env.COMPETITION_INVOICE_READ_CLIENTS,
      },
      authorization,
    );
    const id = requireUuid(invoiceId, "invoiceId");
    const found = await getPool().query<{ invoice_id: string; invoice_number: string; allocation_id: string; liable_party_id: string; amount: string; currency: string; status: string; synthetic_test: boolean; due_at: Date | null; restriction_paused: boolean | null }>(
      `SELECT i.invoice_id, i.invoice_number, i.allocation_id, i.liable_party_id, i.fee_amount_irr::text AS amount, i.currency, i.status, i.synthetic_test,
              CASE WHEN d.closed_as IS NULL THEN d.due_at END AS due_at, CASE WHEN d.closed_as IS NULL THEN d.restriction_paused END AS restriction_paused
         FROM invoice i LEFT JOIN fee_debt d ON d.allocation_id = i.allocation_id AND d.liable_side = i.liable_side
        WHERE i.invoice_id = $1`,
      [id],
    );
    if (!found.rows[0]) throw notFound("Invoice not found");
    const row = found.rows[0];
    // The text that tells the payer where the fee is paid, while the invoice is open: { text, test } or null.
    const account = row.status === "settled" || row.status === "voided" ? null : await shownFeeAccountText(row.synthetic_test);
    return { ...row, due_at: row.due_at ? row.due_at.toISOString() : null, fee_account_text: account };
  }
}
