import "reflect-metadata";
import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { originAllowed } from "./oidc/origins";
import { UnexpectedErrorFilter } from "./unexpected-error.filter";
import { logInfo, setupOpenApi } from "@hamsu/shared";

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ["error", "warn", "log"] });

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

  const adminOrigin = process.env.ADMIN_PANEL_ORIGIN || "http://localhost:3100";
  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      // Reject Admin Panel origin on main identity API (D-054/D-055 separation).
      if (origin && origin === adminOrigin) {
        callback(new Error("Admin Panel must not call main identity APIs"), false);
        return;
      }
      // The configured Main origin only, in every environment. Another origin gets no CORS headers.
      callback(null, Boolean(origin) && originAllowed(origin, undefined));
    },
    credentials: true,
  });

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
