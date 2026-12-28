import { Module } from "@nestjs/common";
import { HealthModule } from "@hamsu/shared";
import { pingDb } from "./infra/db";
import { NotificationsController } from "./http/notifications.controller";
import { SupportController } from "./http/support.controller";
import { AdminController } from "./http/admin.controller";
import { OpsController } from "./http/ops.controller";
import { AccessCodeController } from "./http/access-code.controller";

/** The HTTP application. It starts no consumer and no worker: `main.ts` does that. */
@Module({
  imports: [HealthModule.forRoot("notification-service", [pingDb])],
  controllers: [NotificationsController, SupportController, AdminController, OpsController, AccessCodeController],
})
export class AppModule {}
