import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { setupOpenApi } from "@hamsu/shared";
import { AppModule } from "./app.module";
import { closePool } from "./infra/db";
import { startWorkers } from "./workers";

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ["error", "warn", "log"] });
  setupOpenApi(app, {
    serviceName: "config-service",
    description:
      "Authoritative store of published runtime configuration (PG-config; Decisions D-057, D-103, D-104, D-116, D-153). " +
      "Every route is under /internal/config and is not exposed through Kong. Admin commands use a dedicated Admin IdP " +
      "client; consumer synchronization uses a main-plane service credential whose source is not decided yet.",
  });
  app.enableShutdownHooks();

  // Schema changes are applied by Flyway (Decision D-084), never by this process.
  const stopWorkers = process.env.RUN_WORKERS === "false" ? null : startWorkers();

  const port = Number(process.env.PORT || 3007);
  await app.listen(port, "0.0.0.0");
  console.log(JSON.stringify({ service: "config-service", port, event: "listening" }));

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
