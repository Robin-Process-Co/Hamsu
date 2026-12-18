/**
 * Writes identity OpenAPI JSON. Does not mount Swagger UI.
 */
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "./app.module";

async function main() {
  const app = await NestFactory.create(AppModule, { logger: ["error"] });
  const config = new DocumentBuilder()
    .setTitle("Hamsu identity-service")
    .setDescription(
      "Generated from implemented controllers. Session routes use x-session-id. Non-decide Admin routes use an operator Admin IdP bearer token. Final KYC decide uses the kycCommand service token and is not a public gateway route. Not a public documentation site.",
    )
    .setVersion("0.1.0")
    .addBearerAuth(
      { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      "bearer",
    )
    .addBearerAuth(
      {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT",
        description:
          "Admin IdP client_credentials token for hamsu-admin-kyc-command. Audience hamsu-identity-kyc-command. Not an operator token.",
      },
      "kycCommand",
    )
    .build();
  const document = SwaggerModule.createDocument(app, config);
  const dir = join(__dirname, "..", "openapi");
  mkdirSync(dir, { recursive: true });
  const out = join(dir, "identity.openapi.json");
  writeFileSync(out, JSON.stringify(document, null, 2));
  await app.close();
  process.stdout.write(`${out}\n`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
