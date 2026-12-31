import { Controller, Get, Header, Headers, Param, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import { allocationCounterparty, allocationDisclosure, type AllocationCounterparty, type AllocationDisclosure } from "../competition/disclosure";
import { getPool } from "../infra/db";
import { notFound, unavailable } from "../infra/errors";
import { requireServiceCaller } from "../infra/service-caller";

/**
 * Whether the two parties of an allocation may read each other, for the service that serves the
 * counterparty read (Decision D-291; contract: `Docs/proposals/result-confirmation.md` §6.3).
 * Internal network only; Kong routes nothing here.
 *
 * A service read, not a party's and not an operator's: the caller is a listed client of the service
 * realm with a token for this audience. Closed for everyone until the four settings are given. It
 * is asked at request time, so the answer is the state of that moment. It carries the two party ids
 * and the establishment time only: no name, no amount, no confirmation detail. It changes nothing
 * and activates no financial operation.
 */
@ApiTags("internal-allocations")
@ApiBearerAuth("bearer")
@Controller("internal/allocations")
export class InternalAllocationDisclosureController {
  private caller(authorization: string | undefined): Promise<string> {
    return requireServiceCaller(
      {
        issuer: process.env.ALLOCATION_DISCLOSURE_READ_OIDC_ISSUER, jwksUrl: process.env.ALLOCATION_DISCLOSURE_READ_JWKS_URL,
        audience: process.env.ALLOCATION_DISCLOSURE_READ_AUDIENCE, clients: process.env.ALLOCATION_DISCLOSURE_READ_CLIENTS,
      },
      authorization,
    );
  }

  @Get(":allocationId/disclosure")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    operationId: "allocationDisclosure",
    summary: "The disclosure authorization of an established allocation",
    description:
      "Audience: internal, service caller (audience hamsu-allocation-disclosure-read). 200 for an established allocation; 404 for every other allocation and for an unknown id, without a difference. 503 SERVICE_CALLER_UNCONFIGURED until the caller settings exist.",
  })
  async disclosure(@Headers("authorization") authorization: string | undefined, @Param("allocationId") allocationId: string): Promise<AllocationDisclosure> {
    await this.caller(authorization);
    const found = await allocationDisclosure(getPool(), allocationId);
    if (!found) throw notFound("Allocation not found");
    return found;
  }

  /**
   * The fields one party of an established allocation reads about the other (Decision D-324): for a
   * person the name, for a company its name and its representative's, and the verified mobile number.
   * The same caller and audience as the read above. The asking party is the party the caller
   * established from its own session; it is checked here against the allocation. Identity is asked
   * at request time and the answer is passed on: nothing of it is stored, cached or logged here.
   */
  @Get(":allocationId/counterparty")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    operationId: "allocationCounterparty",
    summary: "What one party of an established allocation reads about the other",
    description:
      "Audience: internal, service caller (audience hamsu-allocation-disclosure-read). 200 { allocation_id, established_at, side, counterparty } when the allocation is established and asking_party_id is one of its two parties; counterparty is null when identity shows nothing about the other party now. The id of the counterparty is not returned. 404 for every other allocation, an unknown id and a party that is not of the allocation, without a difference. 503 PARTY_DISCLOSURE_UNAVAILABLE when identity gives no answer; 503 SERVICE_CALLER_UNCONFIGURED until the caller settings exist; 401 without a valid token; 403 for any other client.",
  })
  @ApiQuery({ name: "asking_party_id", format: "uuid", description: "The party that will see the answer" })
  async counterparty(
    @Headers("authorization") authorization: string | undefined, @Param("allocationId") allocationId: string,
    @Query("asking_party_id") askingPartyId: string | undefined,
  ): Promise<AllocationCounterparty> {
    await this.caller(authorization);
    let found: AllocationCounterparty | null;
    try {
      found = await allocationCounterparty(getPool(), allocationId, typeof askingPartyId === "string" ? askingPartyId : "");
    } catch {
      // No answer is never passed on as "nothing to show".
      throw unavailable("PARTY_DISCLOSURE_UNAVAILABLE", "The details of the counterparty cannot be read now");
    }
    if (!found) throw notFound("Allocation not found");
    return found;
  }
}
