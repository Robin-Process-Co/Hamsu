import { Body, Controller, Get, Headers, Put } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from "@nestjs/swagger";
import { IsBoolean } from "class-validator";
import {
  invoiceIssuanceEnableAllowed, readInvoiceIssuance, readInvoiceIssuanceHistory, setInvoiceIssuance,
} from "../competition/invoice-issuance";
import { syntheticOnly } from "../infra/synthetic-only";
import { authorizeFinanceSuperAdmin } from "../infra/admin-command";
import { conflict } from "../infra/errors";

type HeaderBag = Record<string, string | string[] | undefined>;

export class SetInvoiceIssuanceDto {
  @ApiProperty({ description: "true: allocations issue invoices. false: allocations record obligations only." })
  @IsBoolean()
  enabled!: boolean;
}

/**
 * Invoice issuance control (Decision D-205). Internal network only; Kong routes nothing here.
 *
 * Super Admin only, checked in this service from the verified operator token. The operator
 * recorded with a change is that token's subject; the body carries the wanted state and
 * nothing else. Setting the state it already has changes and records nothing, so a repeated
 * command after an unknown outcome is safe once the state has been read again.
 *
 * Enabling is refused for everyone while its prerequisites are open
 * (`INVOICE_ISSUANCE_ENABLE_PREREQUISITES_MET`); reading and disabling stay possible. Once open,
 * enabling issues no invoice for obligations recorded while issuance was disabled.
 *
 * Decision D-362 item 4: the environment named exactly `stage` may enable, for test invoices of
 * listed test accounts only (`invoiceIssuanceEnableAllowed`). No other environment can.
 */
@ApiTags("internal-finance")
@ApiBearerAuth("bearer")
@Controller("internal/finance/invoice-issuance")
export class InternalInvoiceIssuanceController {
  @Get()
  @ApiOperation({ operationId: "readInvoiceIssuance", summary: "State and history of invoice issuance (Super Admin only)", description: "Audience: internal (hamsu-competition-finance-command). testInvoicesOnly says that whatever is issued here is a test invoice. 503 FINANCIAL_COMMAND_DISABLED while the command client is not configured." })
  async read(@Headers() headers: HeaderBag) {
    await authorizeFinanceSuperAdmin(headers, "invoice_issuance.read", "read");
    return { state: await readInvoiceIssuance(), history: await readInvoiceIssuanceHistory(), enableAvailable: invoiceIssuanceEnableAllowed(process.env.HAMSU_APP_ENV), testInvoicesOnly: syntheticOnly() };
  }

  @Put()
  @ApiOperation({ operationId: "setInvoiceIssuance", summary: "Enable or disable invoice issuance (Super Admin only)", description: "Audience: internal (hamsu-competition-finance-command). Needs a new operator token, used once. 409 INVOICE_ISSUANCE_PREREQUISITES_OPEN for enabled: true while the prerequisites of enabling are open: everywhere but in the environment named exactly stage, where enabling issues test invoices for listed test accounts only (D-362 item 4). 503 FINANCIAL_COMMAND_DISABLED while the command client is not configured." })
  async set(@Headers() headers: HeaderBag, @Body() body: SetInvoiceIssuanceDto) {
    const caller = await authorizeFinanceSuperAdmin(headers, "invoice_issuance.set", "sensitive");
    if (body.enabled && !invoiceIssuanceEnableAllowed(process.env.HAMSU_APP_ENV)) {
      throw conflict("INVOICE_ISSUANCE_PREREQUISITES_OPEN", "Invoice issuance cannot be enabled until its prerequisites are decided. Nothing was changed.");
    }
    return setInvoiceIssuance(caller.operatorId, body.enabled);
  }
}
