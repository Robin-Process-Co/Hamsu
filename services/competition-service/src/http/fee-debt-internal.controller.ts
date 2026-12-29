import { Controller, Get, Header, Headers, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import { feeDebtSnapshot, type FeeDebtSnapshotPage } from "../competition/fee-debt";
import { dbClock } from "../competition/store";
import { getPool } from "../infra/db";
import { badRequest } from "../infra/errors";
import { requireServiceCaller } from "../infra/service-caller";

/**
 * The state of every platform-fee debt, for the service that decides eligibility (Decision D-289;
 * contract: `Docs/proposals/trading-party-identity.md` §4.3). Internal network only; Kong routes
 * nothing here.
 *
 * A service read, not an operator's: the caller is a listed client of the service realm with a
 * token for this audience. Closed for everyone until the four settings are given. It carries no
 * amount and no name, changes nothing and activates no financial operation.
 */
@ApiTags("internal-finance")
@ApiBearerAuth("bearer")
@Controller("internal/fee-debts")
export class InternalFeeDebtController {
  @Get("snapshot")
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    operationId: "feeDebtSnapshot",
    summary: "Every fee debt with its current revision",
    description:
      "Audience: internal, service caller (audience hamsu-fee-debt-read). Every page of one snapshot has the same snapshot_at; next_cursor goes into cursor, and only null ends the snapshot. 503 SERVICE_CALLER_UNCONFIGURED until the caller settings exist.",
  })
  @ApiQuery({ name: "cursor", required: false, description: "next_cursor of the page before." })
  async snapshot(@Headers("authorization") authorization: string | undefined, @Query("cursor") cursor?: unknown): Promise<FeeDebtSnapshotPage> {
    await requireServiceCaller(
      {
        issuer: process.env.FEE_DEBT_READ_OIDC_ISSUER, jwksUrl: process.env.FEE_DEBT_READ_JWKS_URL,
        audience: process.env.FEE_DEBT_READ_AUDIENCE, clients: process.env.FEE_DEBT_READ_CLIENTS,
      },
      authorization,
    );
    if (cursor !== undefined && (typeof cursor !== "string" || cursor === "" || cursor.length > 200)) {
      throw badRequest("CURSOR_INVALID", "The cursor is not one of this snapshot");
    }
    return feeDebtSnapshot(getPool(), typeof cursor === "string" ? cursor : null, dbClock);
  }
}
