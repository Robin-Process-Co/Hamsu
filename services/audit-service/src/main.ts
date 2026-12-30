import "reflect-metadata";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { HealthModule, setupOpenApi } from "@hamsu/shared";
import { startAuditRecordConsumer } from "./record/consumer";

@Module({
  imports: [HealthModule.forRoot("audit-service", [])],
})
class AppModule {}

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ["error", "warn", "log"] });
  setupOpenApi(app, {
    serviceName: "audit-service",
    description:
      "Audit domain service. OpenAPI at /docs per architecture.md §10. No domain route yet: the service writes the central audit record from the events of the other services (Docs/audit-log.md §12.5), and only while AUDIT_RECORD_CONSUMER_ENABLED is \"true\".",
  });
  const port = Number(process.env.PORT || 3006);
  await app.listen(port, "0.0.0.0");
  const stopConsumer = process.env.RUN_WORKERS === "false" ? null : startAuditRecordConsumer();
  app.enableShutdownHooks();
  process.once("SIGTERM", () => void stopConsumer?.());
  console.log(JSON.stringify({ service: "audit-service", port, event: "listening" }));
}
bootstrap();
