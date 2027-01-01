import { Controller, Get, Header, Headers, Param } from "@nestjs/common";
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
      "Audience: internal, service caller (audience hamsu-competition-invoice-read). 200 { invoice_id, allocation_id, liable_party_id, amount, currency, status, synthetic_test }; amount is a decimal string; synthetic_test is true for a test invoice (D-362 item 4). 404 for an unknown id. 503 SERVICE_CALLER_UNCONFIGURED while the settings are missing.",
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
    const found = await getPool().query<{ invoice_id: string; allocation_id: string; liable_party_id: string; amount: string; currency: string; status: string; synthetic_test: boolean }>(
      "SELECT invoice_id, allocation_id, liable_party_id, fee_amount_irr::text AS amount, currency, status, synthetic_test FROM invoice WHERE invoice_id = $1",
      [id],
    );
    if (!found.rows[0]) throw notFound("Invoice not found");
    return found.rows[0];
  }
}
