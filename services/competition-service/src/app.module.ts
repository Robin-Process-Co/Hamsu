import { Module } from "@nestjs/common";
import { HealthModule } from "@hamsu/shared";
import { pingDb } from "./infra/db";
import { InternalCompetitionsController } from "./http/internal.controller";
import { CompetitionsController, InvoicesController, OffersController } from "./http/public.controller";

@Module({
  imports: [HealthModule.forRoot("competition-service", [pingDb])],
  controllers: [OffersController, CompetitionsController, InvoicesController, InternalCompetitionsController],
})
export class AppModule {}
