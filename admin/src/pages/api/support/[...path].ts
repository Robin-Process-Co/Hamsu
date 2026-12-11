import type { NextApiRequest, NextApiResponse } from "next";
import { rejectMainTokenOnAdmin } from "../../../lib/token-guard";
import { identitySupportFetch } from "../../../lib/support-api";

/**
 * Admin BFF for `/api/v1/identity/support/*` (architecture.md §8.5).
 * Forwards the Admin IdP bearer; rejects main-plane token fingerprints when decodable.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const auth = req.headers.authorization;
  if (!auth || !/^Bearer\s+/i.test(auth)) {
    res.status(401).json({ code: "UNAUTHORIZED", message: "Admin bearer required" });
    return;
  }
  const token = auth.replace(/^Bearer\s+/i, "").trim();
  try {
    const payloadJson = Buffer.from(token.split(".")[1] || "", "base64url").toString(
      "utf8",
    );
    const payload = JSON.parse(payloadJson || "{}") as { iss?: string; azp?: string };
    if (rejectMainTokenOnAdmin(payload)) {
      res.status(403).json({
        code: "FORBIDDEN",
        message: "Main-plane tokens are rejected on Admin support BFF",
      });
      return;
    }
  } catch {
    // Let identity-service perform authoritative validation.
  }

  const parts = req.query.path;
  const suffix = Array.isArray(parts) ? parts.join("/") : String(parts || "");
  const target = `/api/v1/identity/support/${suffix}`;
  const method = req.method || "GET";
  try {
    const result = await identitySupportFetch(target, {
      method,
      token,
      body: method === "GET" || method === "HEAD" ? undefined : req.body,
    });
    res.status(result.status).json(result.body);
  } catch {
    res.status(503).json({
      code: "ADMIN_IDP_OR_IDENTITY_UNAVAILABLE",
      message: "Support command API unreachable or Admin IdP not ready",
    });
  }
}
