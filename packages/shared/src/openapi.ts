import type { INestApplication } from "@nestjs/common";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import type { Request, Response, NextFunction } from "express";

export type OpenApiSetupOptions = {
  /** Service display name (architecture.md §10). */
  serviceName: string;
  /** Human description; mark DRAFT contracts explicitly where applicable (D-125). */
  description: string;
  /** Semver shown in OpenAPI info.version. */
  version?: string;
};

/**
 * Whether `/docs` may be mounted.
 * Non-production: enabled. Production: only when `SWAGGER_DOCS_ENABLED=true`
 * (architecture.md §10 administrative gate; see Docs note on interim token).
 */
export function isOpenApiDocsEnabled(): boolean {
  if (process.env.NODE_ENV !== "production") return true;
  return process.env.SWAGGER_DOCS_ENABLED === "true";
}

/**
 * Mounts OpenAPI 3 + Swagger UI at `/docs` per architecture.md §10.
 * Production requires `SWAGGER_DOCS_ENABLED=true` and matching `SWAGGER_DOCS_TOKEN`
 * via `X-Hamsu-Docs-Token` (interim admin gate until Admin-authenticated docs access is wired).
 */
export function setupOpenApi(
  app: INestApplication,
  options: OpenApiSetupOptions,
): void {
  if (!isOpenApiDocsEnabled()) {
    return;
  }

  const expressApp = app.getHttpAdapter().getInstance() as {
    use: (
      path: string,
      handler: (req: Request, res: Response, next: NextFunction) => void,
    ) => void;
  };

  if (process.env.NODE_ENV === "production") {
    const expected = process.env.SWAGGER_DOCS_TOKEN?.trim() ?? "";
    const gate = (req: Request, res: Response, next: NextFunction) => {
      if (!expected) {
        res.status(503).json({
          code: "DOCS_UNAVAILABLE",
          message: "OpenAPI docs require SWAGGER_DOCS_TOKEN in production",
        });
        return;
      }
      const provided = String(req.header("x-hamsu-docs-token") ?? "");
      if (provided !== expected) {
        res.status(401).json({
          code: "DOCS_UNAUTHORIZED",
          message: "Administrative docs token required",
        });
        return;
      }
      next();
    };
    // Nest Swagger UI is under `/docs`; JSON is commonly at `/docs-json`.
    expressApp.use("/docs", gate);
    expressApp.use("/docs-json", gate);
  }

  const config = new DocumentBuilder()
    .setTitle(`Hamsu — ${options.serviceName}`)
    .setDescription(options.description)
    .setVersion(options.version ?? "0.1.0")
    .addBearerAuth(
      {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT",
        description:
          "Kong-verified JWT for authenticated main-plane routes (architecture.md). Public registration/login start endpoints do not require a bearer token.",
      },
      "bearer",
    )
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup("docs", app, document, {
    swaggerOptions: {
      persistAuthorization: true,
      docExpansion: "list",
    },
  });
}
