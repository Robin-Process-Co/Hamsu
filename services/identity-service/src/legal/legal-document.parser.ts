import type { NestExpressApplication } from "@nestjs/platform-express";

const ROUTES = ["/internal/identity/legal-documents/", "/internal/identity/evidence-policies/prepare"];

/** A whole document in two languages, or every rule of an evidence policy, is longer than the usual body limit. Only these internal routes take more. */
export function useLegalDocumentParser(app: NestExpressApplication): void {
  app.useBodyParser("json", {
    limit: "1mb",
    type: (req) => ROUTES.some((route) => req.url?.startsWith(route) === true) && /^application\/json\b/i.test(String(req.headers["content-type"] ?? "")),
  });
  app.useBodyParser("json");
}
