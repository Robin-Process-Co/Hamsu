import "reflect-metadata";
import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { setupOpenApi, stopOnSignals } from "@hamsu/shared";
import { AppModule } from "./app.module";
import { rankingHub } from "./competition/ranking-hub";
import { requireDeadLetterReplaySetting } from "./competition/dead-letter-replay";
import { closePool } from "./infra/db";
import { startWorkers } from "./workers";

async function bootstrap() {
  // A wrong word, or the setting on outside Stage, stops the start.
  requireDeadLetterReplaySetting();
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
      "DRAFT: session transport, the identity participation-context port, the result-confirmation code port " +
      "and the competition.* / allocation.* event names await owner ratification (D-125).",
  });
  // No `enableShutdownHooks()`: the stop below is the only one, so nothing ends the process before
  // the workers have stopped and an event being applied is finished (see `stopOnSignals`).

  // Registered before anything starts, so a signal during the start stops what has started so far.
  let stopWorkers: (() => Promise<void>) | null = null;
  stopOnSignals(
    async () => {
      await stopWorkers?.();
      await rankingHub.stop();
      await app.close();
      await closePool();
    },
    (err) => console.log(JSON.stringify({ service: "competition-service", event: "stop_failed", error: String(err.message).slice(0, 300) })),
  );

  await rankingHub.start();
  // Schema changes are applied by Flyway (Decision D-084), never by this process.
  stopWorkers = process.env.RUN_WORKERS === "false" ? null : await startWorkers();

  const port = Number(process.env.PORT || 3003);
  await app.listen(port, "0.0.0.0");
  console.log(JSON.stringify({ service: "competition-service", port, event: "listening" }));
}
bootstrap();
