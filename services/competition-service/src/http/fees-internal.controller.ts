import { Controller, Get, Headers } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { reconcileLedger } from "../competition/volume-ledger";
import { refuseFinancialCommand } from "../infra/admin-command";
import { getPool } from "../infra/db";

type HeaderBag = Record<string, string | string[] | undefined>;

/**
 * Read-only reconciliation of the settled-volume ledger. Internal network only.
 *
 * This service has no correction command (Decisions D-175, D-177): a payment confirmation is
 * withdrawn in contract-service, where it lives, and the ledger follows the
 * `payment.confirmation_withdrawn` event. Two commands could leave two different states.
 *
 * CLOSED. The route refuses every request, before reading any header, until a check exists
 * that the operator of a verified operator token (D-161) is the singleton Super Admin.
 * No header stated by the caller is read as an authority.
 */
@ApiTags("internal-marketplace")
@ApiBearerAuth("bearer")
@Controller("internal/marketplace/fees")
export class InternalFeesController {
  /** The operator will come from the verified operator token (its `sub`), never from a header. */
  private async superAdmin(_headers: HeaderBag): Promise<string> {
    return refuseFinancialCommand();
  }

  @Get("volume-ledger/reconciliation")
  @ApiOperation({ operationId: "reconcileVolumeLedger", description: "Audience: internal. Lifecycle: implemented but disabled (503 FINANCIAL_COMMAND_DISABLED for every caller).", summary: "CLOSED (always 503). Read-only comparison of the ledger with settled invoices (singleton Super Admin only)" })
  async reconciliation(@Headers() headers: HeaderBag) {
    await this.superAdmin(headers);
    return reconcileLedger(getPool());
  }
}
