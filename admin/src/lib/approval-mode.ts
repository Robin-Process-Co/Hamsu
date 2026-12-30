import type { NextApiRequest, NextApiResponse } from "next";
import { writeAdminAudit } from "./admin-audit";
import type { AdminSession } from "./admin-auth-service";
import { sessionIsSuperAdminSingleton } from "./admin-rbac";
import { CommandOutcomeUnknown, OUTCOME_UNKNOWN_BODY } from "./command-delivery";
import { adminMutationOriginAllowed, clientIp, requireSession } from "./http";
import { identityReadQuery } from "./identity-read-db";
import { sendIdentityCommand } from "./kyc-command-client";
import { reportLostAudit } from "./kyc-review";
import { endRefusedOperatorSession, OPERATOR_REFUSED_BODY } from "./operator-refusal";
import { OperatorTokenRefused } from "./operator-token";

const VIEW = "admin.kyc.approval_mode.view";
const CHANGE = "admin.kyc.approval_mode.change";
const TARGET = "approval_mode";

/** Whether this operator completes such an approval alone. For display; identity-service decides again. */
export async function approvesAlone(session: AdminSession, process: "company_approval" | "legal_text"): Promise<boolean> {
  if (!(await sessionIsSuperAdminSingleton(session))) return false;
  const { rows } = await identityReadQuery<{ approvers: number }>(
    `SELECT approvers FROM approval_mode_change WHERE process = $1 ORDER BY approval_mode_change_id DESC LIMIT 1`, [process]);
  return (rows[0]?.approvers ?? 1) === 1;
}

/**
 * One or two people for an approval (D-352): the singleton Super Admin only, checked on the current session for every
 * request and again by identity-service from the operator token. Nobody can be granted it.
 */
export async function approvalModeRequest(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  if (req.method !== "GET" && req.method !== "POST") {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return;
  }
  const action = req.method === "GET" ? VIEW : CHANGE;
  const record = (actorId: string, name: string, status: "success" | "failure" | "denied" | "incomplete", detail: Record<string, unknown>) =>
    writeAdminAudit({ adminActorId: actorId, action: name, status, targetResourceId: TARGET, ipAddress: clientIp(req), detail })
      .catch(reportLostAudit(name, TARGET, status));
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

  const given = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  // Only the documented fields; identity-service checks their content.
  const body = req.method === "POST" ? { process: given.process, approvers: given.approvers, reason: given.reason } : undefined;
  const asked = body ? { process: typeof body.process === "string" ? body.process.slice(0, 40) : "invalid", approvers: body.approvers === 1 || body.approvers === 2 ? body.approvers : "invalid" } : {};
  const url = `${(process.env.IDENTITY_SUPPORT_API_BASE || "http://identity-service:3001").replace(/\/$/, "")}/internal/identity/approval-modes`;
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
      res.status(503).json({ code: "KYC_COMMAND_UNAVAILABLE", message: "The setting is unavailable. Nothing was changed." });
    }
  }
}
