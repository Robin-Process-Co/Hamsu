import { Controller, Get, Headers, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import type { HeaderBag } from "@hamsu/shared";
import { allocationRecords, allocationReport, debtRecords, financeReport, invoiceRecords } from "../competition/reports";
import { authorizeCommand } from "../infra/admin-command";

type Input = Record<string, unknown>;
const RANGE = "Query: from and to, calendar days in Asia/Tehran written as YYYY-MM-DD, both required and both included, at most 366 days. 400 REPORT_RANGE_REQUIRED, REPORT_RANGE_INVALID, REPORT_FILTER_INVALID.";
const RECORDS = "limit (1 to 200) and offset page the rows. With export=true the export permission is required instead of the read permission and the whole result is answered, at most 10000 rows; a larger one is refused whole with 409 REPORT_EXPORT_TOO_LARGE.";

/**
 * Report reads (Decision D-357). Internal network only; Kong routes nothing here.
 *
 * The marketplace command client and the operator's own token, as for every marketplace command.
 * Market reports and financial reports have separate keys, and exporting has its own key besides
 * the read; no key stands for another and none is granted by this service. Every route only
 * reads. No party, alias, offer price, payment evidence or correction reason is part of an answer.
 * The Admin backend renders files and records each export.
 */
@ApiTags("internal-marketplace")
@ApiBearerAuth("bearer")
@ApiHeader({ name: "x-admin-operator-token", required: true, description: "Operator token from the Admin backend (D-161)" })
@ApiHeader({ name: "x-admin-permission", required: true })
@ApiQuery({ name: "from", required: true })
@ApiQuery({ name: "to", required: true })
@Controller("internal/marketplace/reports")
export class InternalReportsController {
  private async allow(headers: HeaderBag, group: "report_market" | "report_finance", input: Input): Promise<boolean> {
    const forExport = input.export === "true";
    await authorizeCommand(headers, `${group}.${forExport ? "export" : "view"}`, "read");
    return forExport;
  }

  @Get("allocations")
  @ApiOperation({ operationId: "reportAllocations", summary: "Figures of allocations, reserves, established transactions and review cases", description: `Permission report_market:view. ${RANGE} Filter: mode (auction, tender).` })
  async allocations(@Headers() headers: HeaderBag, @Query() input: Input) {
    await authorizeCommand(headers, "report_market.view", "read");
    return allocationReport(input);
  }

  @Get("allocations/records")
  @ApiOperation({ operationId: "reportAllocationRecords", summary: "The allocations behind the figures", description: `Permission report_market:view, or report_market:export with export=true. ${RANGE} Filters: mode, status, reserve (true, false). ${RECORDS}` })
  async allocationRows(@Headers() headers: HeaderBag, @Query() input: Input) {
    return allocationRecords(input, await this.allow(headers, "report_market", input));
  }

  @Get("finance")
  @ApiOperation({ operationId: "reportFinance", summary: "Figures of fees, invoices, payment confirmations and debts", description: `Permission report_finance:view. ${RANGE} Filter: liableSide (organizer, winning_participant). Amounts are IRR as exact decimal text.` })
  async finance(@Headers() headers: HeaderBag, @Query() input: Input) {
    await authorizeCommand(headers, "report_finance.view", "read");
    return financeReport(input);
  }

  @Get("finance/invoices")
  @ApiOperation({ operationId: "reportInvoiceRecords", summary: "The invoices behind the figures", description: `Permission report_finance:view, or report_finance:export with export=true. ${RANGE} Filters: liableSide, status (issued, debt_posted, settled, voided). ${RECORDS}` })
  async invoices(@Headers() headers: HeaderBag, @Query() input: Input) {
    return invoiceRecords(input, await this.allow(headers, "report_finance", input));
  }

  @Get("finance/debts")
  @ApiOperation({ operationId: "reportDebtRecords", summary: "The debts behind the figures", description: `Permission report_finance:view, or report_finance:export with export=true. ${RANGE} Filters: liableSide, state (outstanding, overdue, settled, cancelled). ${RECORDS}` })
  async debts(@Headers() headers: HeaderBag, @Query() input: Input) {
    return debtRecords(input, await this.allow(headers, "report_finance", input));
  }
}
