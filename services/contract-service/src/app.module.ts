import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { HealthModule } from "@hamsu/shared";
import { CounterpartyController } from "./http/counterparty.controller";
import { InternalPaymentsController } from "./http/payments-internal.controller";
import { InternalRejectionReasonTextsController } from "./http/rejection-reason-texts-internal.controller";
import { PaymentReceiptsController } from "./http/receipts.controller";
import { CsrfGuard } from "./infra/csrf";

@Module({
  imports: [HealthModule.forRoot("contract-service", [])],
  controllers: [CounterpartyController, PaymentReceiptsController, InternalPaymentsController, InternalRejectionReasonTextsController],
  providers: [{ provide: APP_GUARD, useClass: CsrfGuard }],
})
export class AppModule {}
