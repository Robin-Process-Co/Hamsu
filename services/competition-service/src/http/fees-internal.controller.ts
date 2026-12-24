import { Body, Controller, Get, Headers, HttpCode, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from "@nestjs/swagger";
import { IsObject, IsOptional, IsString, IsUUID, MaxLength, MinLength } from "class-validator";
import { reconcileLedger, withdrawPaymentConfirmation } from "../competition/volume-ledger";
import { requireMarketCommandCaller, requireOperatorId, requireSuperAdminAuthority } from "../infra/admin-command";
import { getPool } from "../infra/db";

type HeaderBag = Record<string, string | string[] | undefined>;
const one = (headers: HeaderBag, name: string) => {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
};

export class WithdrawPaymentConfirmationDto {
  @ApiProperty({ description: "The original payment confirmation, as recorded from contract-service." })
  @IsString() @MinLength(1) @MaxLength(200)
  paymentConfirmationId!: string;

  @ApiProperty({ format: "uuid", description: "The fee invoice the confirmation settled." })
  @IsUUID()
  invoiceId!: string;

  @ApiPropertyOptional({ format: "uuid", nullable: true, description: "The ledger credit the confirmation produced. Omitted only when it produced none." })
  @IsOptional() @IsUUID()
  ledgerEntryId?: string | null;

  @ApiProperty({ minLength: 3, maxLength: 2000 })
  @IsString() @MinLength(3) @MaxLength(2000)
  reason!: string;

  @ApiProperty({ description: "Supporting evidence; `reference` is required.", example: { reference: "FIN-2027-0012" } })
  @IsObject()
  evidence!: Record<string, unknown>;
}

/**
 * Financial corrections of the settled-volume ledger (Decision D-168). Internal network
 * only. The caller is the marketplace command client of the Admin backend, and the only
 * authority accepted is the singleton Super Admin: no Permission Catalog key opens these
 * routes, and none can be granted for them.
 */
@ApiTags("internal-marketplace")
@ApiBearerAuth("bearer")
@ApiHeader({ name: "x-admin-operator-id", required: true })
@ApiHeader({ name: "x-admin-authority", required: true, description: "Must be super_admin_singleton." })
@Controller("internal/marketplace/fees")
export class InternalFeesController {
  private async superAdmin(headers: HeaderBag): Promise<string> {
    await requireMarketCommandCaller(one(headers, "authorization"));
    requireSuperAdminAuthority(one(headers, "x-admin-authority"), one(headers, "x-admin-permission"));
    return requireOperatorId(one(headers, "x-admin-operator-id"));
  }

  @Post("payment-confirmations/withdraw")
  @HttpCode(200)
  @ApiHeader({ name: "idempotency-key", required: true })
  @ApiOperation({ summary: "Withdraw an erroneous payment confirmation (singleton Super Admin only; append-only, prospective)" })
  async withdraw(@Headers() headers: HeaderBag, @Body() body: WithdrawPaymentConfirmationDto) {
    const actorId = await this.superAdmin(headers);
    return withdrawPaymentConfirmation({
      idempotencyKey: one(headers, "idempotency-key") ?? "",
      paymentConfirmationId: body.paymentConfirmationId,
      invoiceId: body.invoiceId,
      ledgerEntryId: body.ledgerEntryId ?? null,
      reason: body.reason,
      evidence: body.evidence,
      actorId,
      correlationId: one(headers, "x-request-id") ?? null,
    });
  }

  @Get("volume-ledger/reconciliation")
  @ApiOperation({ summary: "Read-only comparison of the ledger with settled invoices (singleton Super Admin only)" })
  async reconciliation(@Headers() headers: HeaderBag) {
    await this.superAdmin(headers);
    return reconcileLedger(getPool());
  }
}
