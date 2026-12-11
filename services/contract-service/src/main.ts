import "reflect-metadata";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { HealthModule, setupOpenApi } from "@hamsu/shared";

@Module({
  imports: [HealthModule.forRoot("contract-service", [])],
})
class AppModule {}

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ["error", "warn", "log"] });
  setupOpenApi(app, {
    serviceName: "contract-service",
    description:
      "Contract domain service. OpenAPI at /docs per architecture.md §10. Domain routes will be documented as implemented against commitment-contract-tracking.md.",
  });
  const port = Number(process.env.PORT || 3004);
  await app.listen(port, "0.0.0.0");
  console.log(JSON.stringify({ service: "contract-service", port, event: "listening" }));
}
bootstrap();
