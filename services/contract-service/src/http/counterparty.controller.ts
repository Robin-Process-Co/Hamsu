import { Controller, Get, Header, Headers, Param } from "@nestjs/common";
import { ApiCookieAuth, ApiOperation, ApiParam, ApiResponse, ApiTags } from "@nestjs/swagger";
import { readCounterparty, type CounterpartyView } from "../transaction/counterparty-read";
import { CounterpartyViewDto, ErrorDto } from "./counterparty.dto";

/**
 * Counterparty read of an established allocation (Decision D-291; contract:
 * `Docs/proposals/result-confirmation.md` §6.2). Audience: Main, a signed-in party of that allocation.
 *
 * - 200: the allocation is established and the reader is one of its two parties. It carries the
 *   fields of Decision D-324 about the other party, read for this request and kept nowhere.
 * - 401 `UNAUTHORIZED`: no valid session.
 * - 409 `COUNTERPARTY_NOT_DISCLOSED`: everything else about the allocation, without a difference.
 * - 503 `COUNTERPARTY_READ_NOT_AVAILABLE` while the read is closed; `DISCLOSURE_UNAVAILABLE`,
 *   `IDENTITY_UNAVAILABLE` or `COUNTERPARTY_DETAILS_UNAVAILABLE` when a dependency gives no answer.
 *
 * A read: it changes nothing, needs no CSRF token and activates no financial operation.
 */
@ApiTags("counterparty")
@ApiCookieAuth()
@Controller("api/v1/contracts/allocations")
export class CounterpartyController {
  @Get(":allocationId/counterparty")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    operationId: "readCounterparty",
    summary: "The counterparty of an established allocation, for one of its two parties",
    description:
      "Audience: Main, a signed-in session. The reader's party comes from identity for that session; nothing the caller states is read as an authority. Closed until COUNTERPARTY_READ_ENABLED is \"true\". The answer is never cached, and every read of the fields is recorded by identity.",
  })
  @ApiParam({ name: "allocationId", format: "uuid" })
  @ApiResponse({ status: 200, type: CounterpartyViewDto, description: "The allocation is established and the reader is one of its two parties" })
  @ApiResponse({ status: 401, type: ErrorDto, description: "UNAUTHORIZED: no valid session" })
  @ApiResponse({
    status: 409, type: ErrorDto,
    description: "COUNTERPARTY_NOT_DISCLOSED: an allocation that is not established, an unknown id, an allocation of other parties, an account that acts for no party; without a difference",
  })
  @ApiResponse({
    status: 503, type: ErrorDto,
    description: "COUNTERPARTY_READ_NOT_AVAILABLE while the read is closed; DISCLOSURE_UNAVAILABLE or IDENTITY_UNAVAILABLE when a dependency gives no answer, which is never read as disclosed or as not disclosed; COUNTERPARTY_DETAILS_UNAVAILABLE when the allocation is disclosed to the reader and the fields cannot be read now",
  })
  counterparty(@Headers("cookie") cookie: string | undefined, @Param("allocationId") allocationId: string): Promise<CounterpartyView> {
    return readCounterparty({ cookie }, allocationId);
  }
}
