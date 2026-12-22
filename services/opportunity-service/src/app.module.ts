import { Module } from "@nestjs/common";
import { HealthModule } from "@hamsu/shared";
import { pingDb } from "./infra/db";
import { InternalOpportunitiesController } from "./http/internal.controller";
import { OpportunitiesController } from "./http/public.controller";

@Module({
  imports: [HealthModule.forRoot("opportunity-service", [pingDb])],
  controllers: [OpportunitiesController, InternalOpportunitiesController],
})
export class AppModule {}
