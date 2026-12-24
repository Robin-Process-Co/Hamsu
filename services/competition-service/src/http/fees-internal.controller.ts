import { Controller, Get, Headers } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { reconcileLedger } from "../competition/volume-ledger";
import { refuseFinancialCommand, requireMarketCommandCaller } from "../infra/admin-command";
import { getPool } from "../infra/db";

type HeaderBag = Record<string, string | string[] | undefined>;
const one = (headers: HeaderBag, name: string) => {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
};

/**
 * Read-only reconciliation of the settled-volume ledger. Internal network only.
 *
 * This service has no correction command (Decisions D-175, D-177): a payment confirmation is
 * withdrawn in contract-service, where it lives, and the ledger follows the
 * `payment.confirmation_withdrawn` event. Two commands could leave two different states.
 *
 * CLOSED. The route refuses every request until the operator-token contract (D-161) is
 * integrated here. No header stated by the caller is read as an authority.
 */
@ApiTags("internal-marketplace")
@ApiBearerAuth("bearer")
@Controller("internal/marketplace/fees")
export class InternalFeesController {
  /** The operator will come from the verified operator token (its `sub`), never from a header. */
  private async superAdmin(headers: HeaderBag): Promise<string> {
    await requireMarketCommandCaller(one(headers, "authorization"));
    return refuseFinancialCommand();
  }

  @Get("volume-ledger/reconciliation")
  @ApiOperation({ summary: "CLOSED (always 503). Read-only comparison of the ledger with settled invoices (singleton Super Admin only)" })
  async reconciliation(@Headers() headers: HeaderBag) {
    await this.superAdmin(headers);
    return reconcileLedger(getPool());
  }
}
