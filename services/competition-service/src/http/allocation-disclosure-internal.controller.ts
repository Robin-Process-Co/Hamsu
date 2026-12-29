import { Controller, Get, Header, Headers, Param } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { allocationDisclosure, type AllocationDisclosure } from "../competition/disclosure";
import { getPool } from "../infra/db";
import { notFound } from "../infra/errors";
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
  @Get(":allocationId/disclosure")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    operationId: "allocationDisclosure",
    summary: "The disclosure authorization of an established allocation",
    description:
      "Audience: internal, service caller (audience hamsu-allocation-disclosure-read). 200 for an established allocation; 404 for every other allocation and for an unknown id, without a difference. 503 SERVICE_CALLER_UNCONFIGURED until the caller settings exist.",
  })
  async disclosure(@Headers("authorization") authorization: string | undefined, @Param("allocationId") allocationId: string): Promise<AllocationDisclosure> {
    await requireServiceCaller(
      {
        issuer: process.env.ALLOCATION_DISCLOSURE_READ_OIDC_ISSUER, jwksUrl: process.env.ALLOCATION_DISCLOSURE_READ_JWKS_URL,
        audience: process.env.ALLOCATION_DISCLOSURE_READ_AUDIENCE, clients: process.env.ALLOCATION_DISCLOSURE_READ_CLIENTS,
      },
      authorization,
    );
    const found = await allocationDisclosure(getPool(), allocationId);
    if (!found) throw notFound("Allocation not found");
    return found;
  }
}
