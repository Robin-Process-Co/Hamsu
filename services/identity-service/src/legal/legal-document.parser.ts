import type { NestExpressApplication } from "@nestjs/platform-express";

const ROUTES = "/internal/identity/legal-documents/";

/** A whole document in two languages is longer than the usual body limit. Only these internal routes take more. */
export function useLegalDocumentParser(app: NestExpressApplication): void {
  app.useBodyParser("json", {
    limit: "1mb",
    type: (req) => Boolean(req.url?.startsWith(ROUTES)) && /^application\/json\b/i.test(String(req.headers["content-type"] ?? "")),
  });
  app.useBodyParser("json");
}
