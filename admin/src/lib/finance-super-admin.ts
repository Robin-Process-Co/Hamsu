import { randomUUID } from "crypto";
import type { NextApiRequest, NextApiResponse } from "next";
import { reportLostRecord, writeAdminAudit } from "./admin-audit";
import type { AdminSession } from "./admin-auth-service";
import { sessionIsSuperAdminSingleton } from "./admin-rbac";
import { OUTCOME_UNKNOWN_BODY } from "./command-delivery";
import { commandOutcome } from "./command-outcome";
import { FinanceCommandDisabled, FinanceCommandUnavailable } from "./finance-command-client";
import { adminMutationOriginAllowed, clientIp, requireSession } from "./http";
import { marketObject } from "./market-admin-policy";
import { MarketCommandUnavailable } from "./market-command-client";
import { endRefusedOperatorSession, OPERATOR_REFUSED_BODY } from "./operator-refusal";
import { OperatorTokenRefused, OperatorTokenUnavailable } from "./operator-token";

/**
 * Functions of the singleton Super Admin in the marketplace services: the financial ones (Decisions D-205, D-281)
 * and the dead letters (`dead-letters-api.ts`), checked on the current session for
 * every request. It is not a Permission Catalog key: nobody can be granted it. The service checks the authority again
 * from the operator's own token. The Admin backend writes no financial data itself.
 */
type AuditStatus = Parameters<typeof writeAdminAudit>[0]["status"];

async function audit(req: NextApiRequest, actor: string, action: string, status: AuditStatus, target: string, detail: Record<string, unknown>): Promise<void> {
  // A failed audit write never turns a denial into an approval, and never hides what was done.
  await writeAdminAudit({ adminActorId: actor, action, status, targetResourceId: target, ipAddress: clientIp(req), detail }).catch(reportLostRecord(action));
}

export async function requireSuperAdmin(req: NextApiRequest, res: NextApiResponse, action: string, method: "GET" | "POST", target: string): Promise<AdminSession | null> {
  if (req.method !== method) {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return null;
  }
  const deny = async (actor: string, reason: string, status: number, code: string, message: string): Promise<null> => {
    await audit(req, actor, `${action}.denied`, "denied", target, { reason });
    res.status(status).json({ code, message });
    return null;
  };
  const session = await requireSession(req);
  if (!session) return deny("unauthenticated", "unauthenticated", 401, "UNAUTHORIZED", "Admin session required");
  const actor = session.keycloakUserId;
  if (session.state !== "active") return deny(actor, "setup_incomplete", 403, "SETUP_INCOMPLETE", "Complete Admin setup first");
  if (method === "POST" && !adminMutationOriginAllowed(req)) return deny(actor, "origin_rejected", 403, "FORBIDDEN", "Cross-origin request rejected");
  let superAdmin: boolean;
  try {
    superAdmin = await sessionIsSuperAdminSingleton(session);
  } catch {
    res.status(503).json({ code: "PERMISSION_LOOKUP_FAILED", message: "The authority could not be checked. Nothing was changed." });
    return null;
  }
  if (!superAdmin) return deny(actor, "not_super_admin_singleton", 403, "SUPER_ADMIN_ONLY", "Only the Super Admin may use this function");
  return session;
}

/** Sends the call and relays the answer. A command is "not carried out" only when that is certain. */
export async function forwardForSuperAdmin(req: NextApiRequest, res: NextApiResponse, session: AdminSession, input: {
  /** The audit action of a command; a read has none. */
  command: string | null;
  target: string;
  detail?: Record<string, unknown>;
  call: (requestId: string) => Promise<{ status: number; body: unknown }>;
}): Promise<void> {
  const { command } = input;
  const requestId = randomUUID();
  const record = async (status: AuditStatus, detail: Record<string, unknown>) => {
    if (command !== null) await audit(req, session.keycloakUserId, command, status, input.target, { ...input.detail, ...detail, requestId });
  };
  let answer: { status: number; body: unknown };
  try {
    answer = await input.call(requestId);
  } catch (err) {
    if (err instanceof OperatorTokenRefused) {
      await record("failure", { reason: "operator_token_refused" });
      await endRefusedOperatorSession(session);
      res.status(401).json(OPERATOR_REFUSED_BODY);
      return;
    }
    if (err instanceof FinanceCommandDisabled) {
      await record("failure", { reason: "command_disabled" });
      res.status(503).json({ code: err.code, message: "This financial function is not set up on this server. Nothing was changed." });
      return;
    }
    if (command === null || err instanceof FinanceCommandUnavailable || err instanceof MarketCommandUnavailable || err instanceof OperatorTokenUnavailable) {
      await record("failure", { reason: "command_unavailable" });
      res.status(503).json({ code: "MARKET_COMMAND_UNAVAILABLE", message: "The service is unavailable. Nothing was changed." });
      return;
    }
    await record("incomplete", { reason: "outcome_unknown" });
    res.status(504).json(OUTCOME_UNKNOWN_BODY);
    return;
  }
  // The audit row says what the operator is told: a server failure does not prove that nothing was recorded.
  const code = marketObject(answer.body)?.code;
  const outcome = commandOutcome(answer.status, typeof code === "string" ? code : null);
  await record(outcome === "ok" ? "success" : outcome === "unknown" ? "incomplete" : "failure", { serviceStatus: answer.status });
  res.status(answer.status).json(answer.body);
}
