import "reflect-metadata";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { HealthModule, setupOpenApi } from "@hamsu/shared";

@Module({
  imports: [HealthModule.forRoot("competition-service", [])],
})
class AppModule {}

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ["error", "warn", "log"] });
  setupOpenApi(app, {
    serviceName: "competition-service",
    description:
      "Competition domain service. OpenAPI at /docs per architecture.md §10. Domain routes will be documented as implemented against competition-rules.md.",
  });
  const port = Number(process.env.PORT || 3003);
  await app.listen(port, "0.0.0.0");
  console.log(JSON.stringify({ service: "competition-service", port, event: "listening" }));
}
bootstrap();
