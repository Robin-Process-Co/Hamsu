import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { HealthModule } from "@hamsu/shared";
import { CsrfGuard } from "./infra/csrf";
import { pingDb } from "./infra/db";
import { InternalCompetitionsController } from "./http/internal.controller";
import { InternalDeadLettersController } from "./http/dead-letters-internal.controller";
import { CompetitionsController, InvoicesController, OffersController } from "./http/public.controller";
import { InternalAllocationDisclosureController } from "./http/allocation-disclosure-internal.controller";
import { ConfigSyncController } from "./http/config-sync.controller";
import { InternalConfirmationReviewController } from "./http/confirmation-review-internal.controller";
import { InternalFeeDebtController } from "./http/fee-debt-internal.controller";
import { InternalFeeAccountTextController } from "./http/fee-account-text-internal.controller";
import { InternalFeesController } from "./http/fees-internal.controller";
import { InternalInvoiceFactsController } from "./http/invoice-facts-internal.controller";
import { InternalInvoiceIssuanceController } from "./http/invoice-issuance-internal.controller";
import { InternalReleaseCauseController } from "./http/release-cause-internal.controller";
import { InternalReportsController } from "./http/reports-internal.controller";

@Module({
  imports: [HealthModule.forRoot("competition-service", [pingDb])],
  controllers: [ConfigSyncController, InternalInvoiceFactsController, OffersController, CompetitionsController, InvoicesController, InternalDeadLettersController, InternalCompetitionsController, InternalConfirmationReviewController, InternalFeesController, InternalFeeDebtController, InternalAllocationDisclosureController, InternalInvoiceIssuanceController, InternalFeeAccountTextController, InternalReleaseCauseController, InternalReportsController],
  providers: [{ provide: APP_GUARD, useClass: CsrfGuard }],
})
export class AppModule {}
