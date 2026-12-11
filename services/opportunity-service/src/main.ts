import "reflect-metadata";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { HealthModule, setupOpenApi } from "@hamsu/shared";

@Module({
  imports: [HealthModule.forRoot("opportunity-service", [])],
})
class AppModule {}

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ["error", "warn", "log"] });
  setupOpenApi(app, {
    serviceName: "opportunity-service",
    description:
      "Opportunity domain service. OpenAPI at /docs per architecture.md §10. Domain routes will be documented as implemented against opportunity-publishing.md.",
  });
  const port = Number(process.env.PORT || 3002);
  await app.listen(port, "0.0.0.0");
  console.log(JSON.stringify({ service: "opportunity-service", port, event: "listening" }));
}
bootstrap();
