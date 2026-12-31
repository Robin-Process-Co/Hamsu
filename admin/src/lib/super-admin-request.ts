import type { NextApiRequest, NextApiResponse } from "next";
import { writeAdminAudit } from "./admin-audit";
import { sessionIsSuperAdminSingleton } from "./admin-rbac";
import { CommandOutcomeUnknown, OUTCOME_UNKNOWN_BODY } from "./command-delivery";
import { adminMutationOriginAllowed, clientIp, requireSession } from "./http";
import { sendIdentityCommand } from "./kyc-command-client";
import { reportLostAudit } from "./kyc-review";
import { endRefusedOperatorSession, OPERATOR_REFUSED_BODY } from "./operator-refusal";
import { OperatorTokenRefused } from "./operator-token";

export type SuperAdminOperation = {
  action: string; target: string;
  /** Below /internal/identity/ of identity-service. */
  path: string;
  /** Only the documented fields; identity-service checks their content. Left out for a read. */
  body?: Record<string, unknown>;
  /** What the audit record says besides the outcome. Never what somebody wrote. */
  detail?: Record<string, unknown>;
  /** The message when nothing was sent. */
  unavailable: string;
};

/**
 * An identity function without a permission key (D-124, D-352): the singleton Super Admin only, checked on the current
 * session for every request and again by identity-service from the operator token. Nobody can be granted it.
 */
export async function superAdminRequest(req: NextApiRequest, res: NextApiResponse, operation: SuperAdminOperation): Promise<void> {
  const { action, target, body, detail: asked = {} } = operation;
  const record = (actorId: string, name: string, status: "success" | "failure" | "denied" | "incomplete", detail: Record<string, unknown>) =>
    writeAdminAudit({ adminActorId: actorId, action: name, status, targetResourceId: target, ipAddress: clientIp(req), detail })
      .catch(reportLostAudit(name, target, status));
  const deny = async (actorId: string, status: number, code: string, message: string, reason: string) => {
    await record(actorId, `${action}.denied`, "denied", { reason });
    res.status(status).json({ code, message });
  };
  const session = await requireSession(req);
  if (!session) return deny("unauthenticated", 401, "UNAUTHORIZED", "Admin session required", "unauthenticated");
  const actor = session.keycloakUserId;
  if (session.state !== "active") return deny(actor, 403, "SETUP_INCOMPLETE", "Complete Admin setup first", "setup_incomplete");
  if (req.method === "POST" && !adminMutationOriginAllowed(req)) return deny(actor, 403, "FORBIDDEN", "Cross-origin request rejected", "origin_rejected");
  let superAdmin: boolean;
  try {
    superAdmin = await sessionIsSuperAdminSingleton(session);
  } catch {
    res.status(503).json({ code: "PERMISSION_LOOKUP_FAILED", message: "Permission lookup failed" });
    return;
  }
  if (!superAdmin) return deny(actor, 403, "SUPER_ADMIN_ONLY", "Only the Super Admin may use this function", "not_super_admin_singleton");

  const url = `${(process.env.IDENTITY_SUPPORT_API_BASE || "http://identity-service:3001").replace(/\/$/, "")}/internal/identity/${operation.path}`;
  try {
    const answer = await sendIdentityCommand(session, url, { method: body ? "POST" : "GET", body, sensitive: Boolean(body) });
    await record(actor, action, answer.status < 300 ? "success" : "failure", { ...asked, identityStatus: answer.status });
    res.status(answer.status).json(answer.body);
  } catch (err) {
    const unknown = err instanceof CommandOutcomeUnknown;
    const refused = err instanceof OperatorTokenRefused;
    await record(actor, action, unknown ? "incomplete" : "failure", {
      ...asked, reason: unknown ? "outcome_unknown" : refused ? "operator_token_refused" : "command_unavailable",
    });
    if (refused) {
      await endRefusedOperatorSession(session);
      res.status(401).json(OPERATOR_REFUSED_BODY);
    } else if (unknown) {
      res.status(504).json(OUTCOME_UNKNOWN_BODY);
    } else {
      res.status(503).json({ code: "KYC_COMMAND_UNAVAILABLE", message: operation.unavailable });
    }
  }
}
