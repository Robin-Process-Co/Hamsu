import "reflect-metadata";
import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { setupOpenApi } from "@hamsu/shared";
import { AppModule } from "./app.module";
import { rankingHub } from "./competition/ranking-hub";
import { closePool } from "./infra/db";
import { startWorkers } from "./workers";

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ["error", "warn", "log"] });
  // Bodies are validated against DTOs; unknown fields are refused, values are not coerced
  // (decimal strings must stay strings).
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }));
  setupOpenApi(app, {
    serviceName: "competition-service",
    description:
      "Offers, automatic bidding, ranking, allocation, reserves and fee invoices (competition-rules.md). " +
      "Public routes are under /api/v1/offers, /api/v1/competitions and /api/v1/invoices. " +
      "Routes under /internal/marketplace are internal Admin commands and are not exposed through Kong. " +
      "DRAFT: session transport, the identity participation-context port, the commitment.signed payload " +
      "and the competition.* / allocation.* event names await owner ratification (D-125).",
  });
  app.enableShutdownHooks();

  await rankingHub.start();
  // Schema changes are applied by Flyway (Decision D-084), never by this process.
  const stopWorkers = process.env.RUN_WORKERS === "false" ? null : await startWorkers();

  const port = Number(process.env.PORT || 3003);
  await app.listen(port, "0.0.0.0");
  console.log(JSON.stringify({ service: "competition-service", port, event: "listening" }));

  const shutdown = async () => {
    await stopWorkers?.();
    await rankingHub.stop();
    await app.close();
    await closePool();
    process.exit(0);
  };
  process.once("SIGTERM", () => void shutdown());
  process.once("SIGINT", () => void shutdown());
}
bootstrap();
