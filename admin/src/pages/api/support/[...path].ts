import type { NextApiRequest, NextApiResponse } from "next";
import { rejectMainTokenOnAdmin } from "../../../lib/token-guard";
import { identitySupportFetch } from "../../../lib/support-api";
import { adminMutationOriginAllowed, requireSession } from "../../../lib/http";

/**
 * Admin BFF for identity support tickets (architecture.md §8.5).
 * Requires completed Admin setup session (D-130) and rejects main-plane tokens.
 * Only allowlisted operations are forwarded. KYC review and decisions use the
 * dedicated `/api/identity/kyc/*` routes with server-side capability checks (D-141 / D-144).
 */
const FORWARDED: ReadonlySet<string> = new Set(["GET tickets", "POST tickets"]);

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const session = await requireSession(req);
  if (!session) {
    res.status(401).json({ code: "UNAUTHORIZED", message: "Admin session required" });
    return;
  }
  if (session.state !== "active") {
    res.status(403).json({
      code: "SETUP_INCOMPLETE",
      message: "Administrative APIs are unavailable until password change and verified TOTP complete",
    });
    return;
  }

  const parts = req.query.path;
  const suffix = Array.isArray(parts) ? parts.join("/") : String(parts || "");
  const method = req.method || "GET";
  if (!FORWARDED.has(`${method} ${suffix}`)) {
    res.status(404).json({ code: "NOT_FOUND", message: "Support operation not available" });
    return;
  }
  if (method === "POST" && !adminMutationOriginAllowed(req)) {
    res.status(403).json({ code: "FORBIDDEN", message: "Cross-origin request rejected" });
    return;
  }

  // Only the signed-in Admin session's own token is forwarded. A browser-supplied
  // Authorization header is ignored, so no pasted credential can stand in for the session.
  const token = session.accessToken;
  if (!token) {
    res.status(401).json({
      code: "UNAUTHORIZED",
      message: "Admin bearer unavailable; sign in again after setup",
    });
    return;
  }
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

  const target = `/api/v1/identity/support/${suffix}`;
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
