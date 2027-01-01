import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { setupOpenApi } from "@hamsu/shared";
import { AppModule } from "./app.module";
import { useReceiptUploadParser } from "./http/receipts.controller";
import { httpInvoiceRead } from "./infra/invoice-read";
import { setInvoiceReadPort } from "./payment/payment-confirmation";
import { startAllocationRecordConsumer } from "./transaction/consumer";
import { startWorkers } from "./workers";

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ["error", "warn", "log"] });
  useReceiptUploadParser(app);
  // The invoice is read from its owner with this service's own identity. Without its settings
  // the read gives no answer, and nothing is confirmed and no receipt is taken.
  setInvoiceReadPort(httpInvoiceRead);
  setupOpenApi(app, {
    serviceName: "contract-service",
    description:
      "Contract domain service. OpenAPI at /docs per architecture.md §10. Routes: the counterparty read of an established allocation (Decision D-291, Docs/proposals/result-confirmation.md §6.2), closed until COUNTERPARTY_READ_ENABLED is \"true\"; the payer's payment receipts (Decisions D-005 and D-300, Docs/proposals/payment-receipt-routes.md), closed until PAYMENT_RECEIPT_ROUTES_ENABLED is \"true\"; the internal Admin commands on payment evidence, closed until their command client is configured.",
  });
  const port = Number(process.env.PORT || 3004);
  await app.listen(port, "0.0.0.0");
  // The publisher and the consumer each run only while their own switch is on (infra/financial-switches.ts,
  // infra/disclosure-switches.ts); the public routes of this service are closed until their own switches are on.
  const stopWorkers = process.env.RUN_WORKERS === "false" ? null : startWorkers();
  const stopConsumer = process.env.RUN_WORKERS === "false" ? null : startAllocationRecordConsumer();
  app.enableShutdownHooks();
  process.once("SIGTERM", () => void stopWorkers?.());
  process.once("SIGTERM", () => void stopConsumer?.());
  console.log(JSON.stringify({ service: "contract-service", port, event: "listening" }));
}
bootstrap();
