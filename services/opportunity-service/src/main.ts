import "reflect-metadata";
import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { setupOpenApi } from "@hamsu/shared";
import { AppModule } from "./app.module";
import { useUploadParser } from "./http/documents.controller";
import { closePool } from "./infra/db";
import { startWorkers } from "./workers";

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ["error", "warn", "log"] });
  useUploadParser(app);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }));
  setupOpenApi(app, {
    serviceName: "opportunity-service",
    description:
      "Opportunity drafts, publication approval, lifecycle, cancellation and Automatic Extension remainder " +
      "(opportunity-publishing.md, state-machines.md §4). Public routes are under /api/v1/opportunities. " +
      "Routes under /internal/marketplace are internal Admin commands and are not exposed through Kong. " +
      "DRAFT: session transport, the identity participation-context port and the opportunity.activated / " +
      "opportunity.cancelled / opportunity.rejected event names await owner ratification (D-125).",
  });
  app.enableShutdownHooks();

  // Schema changes are applied by Flyway (Decision D-084), never by this process.
  const stopWorkers = process.env.RUN_WORKERS === "false" ? null : await startWorkers();

  const port = Number(process.env.PORT || 3002);
  await app.listen(port, "0.0.0.0");
  console.log(JSON.stringify({ service: "opportunity-service", port, event: "listening" }));

  const shutdown = async () => {
    await stopWorkers?.();
    await app.close();
    await closePool();
    process.exit(0);
  };
  process.once("SIGTERM", () => void shutdown());
  process.once("SIGINT", () => void shutdown());
}
bootstrap();
