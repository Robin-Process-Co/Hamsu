import "reflect-metadata";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { HealthModule, setupOpenApi } from "@hamsu/shared";
import { CounterpartyController } from "./http/counterparty.controller";
import { startAllocationRecordConsumer } from "./transaction/consumer";
import { startWorkers } from "./workers";

@Module({
  imports: [HealthModule.forRoot("contract-service", [])],
  controllers: [CounterpartyController],
})
class AppModule {}

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ["error", "warn", "log"] });
  setupOpenApi(app, {
    serviceName: "contract-service",
    description:
      "Contract domain service. OpenAPI at /docs per architecture.md §10. Routes: the counterparty read of an established allocation (Decision D-291, Docs/proposals/result-confirmation.md §6.2), closed until COUNTERPARTY_READ_ENABLED is \"true\".",
  });
  const port = Number(process.env.PORT || 3004);
  await app.listen(port, "0.0.0.0");
  // The publisher and the consumer each run only while their own switch is on (infra/financial-switches.ts,
  // infra/disclosure-switches.ts); the one route of this service is closed until its switch is on.
  const stopWorkers = process.env.RUN_WORKERS === "false" ? null : startWorkers();
  const stopConsumer = process.env.RUN_WORKERS === "false" ? null : startAllocationRecordConsumer();
  app.enableShutdownHooks();
  process.once("SIGTERM", () => void stopWorkers?.());
  process.once("SIGTERM", () => void stopConsumer?.());
  console.log(JSON.stringify({ service: "contract-service", port, event: "listening" }));
}
bootstrap();
