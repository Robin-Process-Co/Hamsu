import "reflect-metadata";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { HealthModule, setupOpenApi } from "@hamsu/shared";

@Module({
  imports: [HealthModule.forRoot("config-service", [])],
})
class AppModule {}

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ["error", "warn", "log"] });
  setupOpenApi(app, {
    serviceName: "config-service",
    description:
      "Config domain service. OpenAPI at /docs per architecture.md §10. Domain routes will be documented as implemented against admin-panel.md / architecture configuration ownership.",
  });
  const port = Number(process.env.PORT || 3007);
  await app.listen(port, "0.0.0.0");
  console.log(JSON.stringify({ service: "config-service", port, event: "listening" }));
}
bootstrap();
