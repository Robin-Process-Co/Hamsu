import { Module } from "@nestjs/common";
import { HealthModule } from "@hamsu/shared";
import { pingDb } from "./infra/db";
import { AdminConfigController, SyncController } from "./http/internal.controller";

@Module({
  imports: [HealthModule.forRoot("config-service", [pingDb])],
  // `sync/...` is declared first so it is never read as a version route.
  controllers: [SyncController, AdminConfigController],
})
export class AppModule {}
