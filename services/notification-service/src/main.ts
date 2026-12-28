import "reflect-metadata";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { HealthModule, ServiceErrorFilter, setupOpenApi } from "@hamsu/shared";
import { closePool, pingDb } from "./infra/db";
import { startWorkers } from "./workers";
import { setAdminAuthority } from "./admin/authority";
import { commandAuthority } from "./admin/command-authority";
import { NotificationsController } from "./http/notifications.controller";
import { SupportController } from "./http/support.controller";
import { AdminController } from "./http/admin.controller";
import { OpsController } from "./http/ops.controller";
import { AccessCodeController } from "./http/access-code.controller";

@Module({
  imports: [HealthModule.forRoot("notification-service", [pingDb])],
  controllers: [NotificationsController, SupportController, AdminController, OpsController, AccessCodeController],
})
class AppModule {}

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ["error", "warn", "log"] });
  app.useGlobalFilters(new ServiceErrorFilter("notification-service", app.getHttpAdapter()));
  setupOpenApi(app, {
    serviceName: "notification-service",
    description:
      "Notification domain service. OpenAPI at /docs per architecture.md §10. Domain routes will be documented as implemented against notifications.md.",
  });
  const port = Number(process.env.PORT || 3005);
  app.enableShutdownHooks();
  setAdminAuthority(commandAuthority);
  await app.listen(port, "0.0.0.0");
  console.log(JSON.stringify({ service: "notification-service", port, event: "listening" }));
  const stopWorkers = startWorkers();

  const shutdown = async () => {
    await stopWorkers();
    await app.close();
    await closePool();
    process.exit(0);
  };
  process.once("SIGTERM", () => void shutdown());
  process.once("SIGINT", () => void shutdown());
}
bootstrap();
