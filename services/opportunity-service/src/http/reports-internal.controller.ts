import { Controller, Get, Headers, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import type { HeaderBag } from "@hamsu/shared";
import { authorizeCommand } from "../infra/admin-command";
import { opportunityRecords, opportunityReport } from "../opportunity/reports";

type Input = Record<string, unknown>;
const RANGE = "Query: from and to, calendar days in Asia/Tehran written as YYYY-MM-DD, both required and both included, at most 366 days. 400 REPORT_RANGE_REQUIRED, REPORT_RANGE_INVALID, REPORT_FILTER_INVALID.";

/**
 * Report reads of opportunities (Decision D-357). Internal network only; Kong routes nothing here.
 *
 * The marketplace command client and the operator's own token, as for every marketplace command.
 * Reading and exporting have separate keys; neither stands for the other and none is granted by
 * this service. Both routes only read. No organizer, account, title or free text is part of an answer.
 */
@ApiTags("internal-marketplace")
@ApiBearerAuth("bearer")
@ApiHeader({ name: "x-admin-operator-token", required: true, description: "Operator token from the Admin backend (D-161)" })
@ApiHeader({ name: "x-admin-permission", required: true })
@ApiQuery({ name: "from", required: true })
@ApiQuery({ name: "to", required: true })
@Controller("internal/marketplace/reports")
export class InternalReportsController {
  @Get("opportunities")
  @ApiOperation({ operationId: "reportOpportunities", summary: "Figures of opportunities and competitions", description: `Permission report_market:view. ${RANGE} Filters: mode (auction, tender), categoryId.` })
  async opportunities(@Headers() headers: HeaderBag, @Query() input: Input) {
    await authorizeCommand(headers, "report_market.view", "read");
    return opportunityReport(input);
  }

  @Get("opportunities/records")
  @ApiOperation({ operationId: "reportOpportunityRecords", summary: "The opportunities behind the figures", description: `Permission report_market:view, or report_market:export with export=true. ${RANGE} Filters: mode, state, categoryId. limit (1 to 200) and offset page the rows; with export=true the whole result is answered, at most 10000 rows, and a larger one is refused whole with 409 REPORT_EXPORT_TOO_LARGE.` })
  async records(@Headers() headers: HeaderBag, @Query() input: Input) {
    const forExport = input.export === "true";
    await authorizeCommand(headers, forExport ? "report_market.export" : "report_market.view", "read");
    return opportunityRecords(input, forExport);
  }
}
