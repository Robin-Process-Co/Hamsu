import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { HealthModule } from "@hamsu/shared";
import { CsrfGuard } from "./infra/csrf";
import { pingDb } from "./infra/db";
import { InternalOpportunitiesController } from "./http/internal.controller";
import { OpportunitiesController } from "./http/public.controller";

@Module({
  imports: [HealthModule.forRoot("opportunity-service", [pingDb])],
  controllers: [OpportunitiesController, InternalOpportunitiesController],
  providers: [{ provide: APP_GUARD, useClass: CsrfGuard }],
})
export class AppModule {}
