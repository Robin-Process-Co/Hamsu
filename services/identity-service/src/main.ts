import "reflect-metadata";
import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module";
import { useLegalDocumentParser } from "./legal/legal-document.parser";
import { corsOrigin } from "./oidc/origins";
import { requireSyntheticSetting } from "./participation/synthetic-account";
import { UnexpectedErrorFilter } from "./unexpected-error.filter";
import { logInfo, setupOpenApi } from "@hamsu/shared";

async function bootstrap() {
  requireSyntheticSetting();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ["error", "warn", "log"] });

  useLegalDocumentParser(app);
  app.useGlobalFilters(new UnexpectedErrorFilter(app.getHttpAdapter()));

  // Dual-layer validation: Nest DTO pipe is authoritative for HTTP bodies (agent.md).
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  app.enableCors({ origin: corsOrigin, credentials: true });

  setupOpenApi(app, {
    serviceName: "identity-service",
    description: [
      "Main-plane identity / authentication HTTP surface (`/api/v1`).",
      "Canonical registration: `/api/v1/auth/register/*`; login: `/api/v1/auth/login/*`.",
      "Aligned with `user-registration-authentication.md`, architecture.md §10 / §10.2, Decision D-126 Keycloak lifetimes.",
      "Product OpenAPI field catalog remains DRAFT under Decision D-125. Finnotech paths are out of scope.",
      "Passwords, OTPs, and reset tokens must never appear in logs or URL query strings.",
    ].join(" "),
  });

  const port = Number(process.env.PORT || 3001);
  await app.listen(port, "0.0.0.0");
  logInfo("identity-service", "listening", { port, plane: "main" });
}

bootstrap();
