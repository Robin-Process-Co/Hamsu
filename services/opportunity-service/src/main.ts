import "reflect-metadata";
import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { setupOpenApi, stopOnSignals } from "@hamsu/shared";
import { AppModule } from "./app.module";
import { useUploadParser } from "./http/documents.controller";
import { closePool } from "./infra/db";
import { requireStageReviewSetting } from "./infra/stage-review";
import { requireDeadLetterReplaySetting } from "./opportunity/dead-letter-replay";
import { startWorkers } from "./workers";

async function bootstrap() {
  // A wrong word, or the setting on outside Stage, stops the start (D-362).
  requireStageReviewSetting();
  requireDeadLetterReplaySetting();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ["error", "warn", "log"] });
  useUploadParser(app);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }));
  setupOpenApi(app, {
    serviceName: "opportunity-service",
    description:
      "Opportunity drafts, publication approval, lifecycle, cancellation and Automatic Extension remainder " +
      "(opportunity-publishing.md, state-machines.md §4). Public routes are under /api/v1/opportunities. " +
      "Routes under /internal/marketplace are internal Admin commands and are not exposed through Kong. " +
      "Every command of a signed-in account is refused with 403 SYNTHETIC_ACCOUNT_REQUIRED where only listed test accounts may act (D-362) and the account is not one now; reads are not. " +
      "DRAFT: session transport, the identity participation-context port and the opportunity.activated / " +
      "opportunity.cancelled / opportunity.rejected event names await owner ratification (D-125).",
  });
  // No `enableShutdownHooks()`: the stop below is the only one, so nothing ends the process before
  // the workers have stopped and an event being applied is finished (see `stopOnSignals`).

  // Registered before anything starts, so a signal during the start stops what has started so far.
  let stopWorkers: (() => Promise<void>) | null = null;
  stopOnSignals(
    async () => {
      await stopWorkers?.();
      await app.close();
      await closePool();
    },
    (err) => console.log(JSON.stringify({ service: "opportunity-service", event: "stop_failed", error: String(err.message).slice(0, 300) })),
  );

  // Schema changes are applied by Flyway (Decision D-084), never by this process.
  stopWorkers = process.env.RUN_WORKERS === "false" ? null : await startWorkers();

  const port = Number(process.env.PORT || 3002);
  await app.listen(port, "0.0.0.0");
  console.log(JSON.stringify({ service: "opportunity-service", port, event: "listening" }));
}
bootstrap();
