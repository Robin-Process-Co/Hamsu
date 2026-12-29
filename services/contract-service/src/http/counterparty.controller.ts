import { Controller, Get, Header, Headers, Param } from "@nestjs/common";
import { readCounterparty, type CounterpartyView } from "../transaction/counterparty-read";

/**
 * Counterparty read of an established allocation (Decision D-291; contract:
 * `Docs/proposals/result-confirmation.md` §6.2). Audience: Main, a signed-in party of that allocation.
 *
 * - 200: the allocation is established and the reader is one of its two parties.
 * - 401 `UNAUTHORIZED`: no valid session.
 * - 409 `COUNTERPARTY_NOT_DISCLOSED`: everything else about the allocation, without a difference.
 * - 503 `COUNTERPARTY_READ_NOT_AVAILABLE` while the read is closed; `DISCLOSURE_UNAVAILABLE` or
 *   `IDENTITY_UNAVAILABLE` when a dependency gives no answer.
 *
 * A read: it changes nothing, needs no CSRF token and activates no financial operation.
 */
@Controller("api/v1/contracts/allocations")
export class CounterpartyController {
  @Get(":allocationId/counterparty")
  @Header("Cache-Control", "no-store")
  counterparty(@Headers("cookie") cookie: string | undefined, @Param("allocationId") allocationId: string): Promise<CounterpartyView> {
    return readCounterparty({ cookie }, allocationId);
  }
}
