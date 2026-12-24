import type { NextApiRequest, NextApiResponse } from "next";
import { sessionIsSuperAdminSingleton } from "../../../lib/admin-rbac";
import { endRefusedOperatorSession, OPERATOR_REFUSED_BODY } from "../../../lib/operator-refusal";
import { CommandOutcomeUnknown, OUTCOME_UNKNOWN_BODY } from "../../../lib/command-delivery";
import { OperatorTokenRefused } from "../../../lib/operator-token";
import { identitySupportCommand } from "../../../lib/support-api";
import { adminMutationOriginAllowed, requireSession } from "../../../lib/http";

/**
 * Admin BFF for identity support tickets (architecture.md §8.5).
 * Requires a completed Admin setup session (D-130); no browser-supplied credential is used.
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

  // No permission key is catalogued for these operations (D-124): Super Admin only, checked here
  // now and again by identity-service from the operator token. A browser-supplied Authorization
  // header is ignored.
  try {
    if (!(await sessionIsSuperAdminSingleton(session))) {
      res.status(403).json({ code: "FORBIDDEN", message: "Support operations are limited to the Super Admin" });
      return;
    }
  } catch {
    res.status(503).json({ code: "PERMISSION_LOOKUP_FAILED", message: "Permission lookup failed" });
    return;
  }
  try {
    const result = await identitySupportCommand(session, "tickets", { method: method as "GET" | "POST", body: req.body });
    res.status(result.status).json(result.body);
  } catch (err) {
    if (err instanceof OperatorTokenRefused) {
      await endRefusedOperatorSession(session);
      res.status(401).json(OPERATOR_REFUSED_BODY);
      return;
    }
    if (err instanceof CommandOutcomeUnknown) {
      res.status(504).json(OUTCOME_UNKNOWN_BODY);
      return;
    }
    res.status(503).json({ code: "ADMIN_IDP_OR_IDENTITY_UNAVAILABLE", message: "Support commands are unavailable" });
  }
}
