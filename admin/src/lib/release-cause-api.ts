import { randomUUID } from "crypto";
import type { NextApiRequest, NextApiResponse } from "next";
import { reportLostRecord, writeAdminAudit } from "./admin-audit";
import type { AdminSession } from "./admin-auth-service";
import { sessionIsSuperAdminSingleton } from "./admin-rbac";
import { OUTCOME_UNKNOWN_BODY } from "./command-delivery";
import { commandOutcome } from "./command-outcome";
import { FinanceCommandDisabled, FinanceCommandUnavailable, dispatchFinanceCommand } from "./finance-command-client";
import { adminMutationOriginAllowed, clientIp, requireSession } from "./http";
import { isMarketUuid, marketObject } from "./market-admin-policy";
import { endRefusedOperatorSession, OPERATOR_REFUSED_BODY } from "./operator-refusal";
import { OperatorTokenRefused, OperatorTokenUnavailable } from "./operator-token";
import { RELEASE_CAUSES } from "./release-cause";

/**
 * Released allocations and the cause of a release (Decision D-281).
 *
 * The singleton Super Admin only, checked on the current session for every request. It is not a
 * Permission Catalog key: nobody can be granted it. The service checks the authority again from
 * the operator's own token. The Admin backend writes no financial data itself.
 */
type AuditStatus = Parameters<typeof writeAdminAudit>[0]["status"];
const LIST = "admin.finance.released_allocations.list";
const RECORD = "admin.finance.release_cause.record";

async function audit(req: NextApiRequest, actor: string, action: string, status: AuditStatus, target: string, detail: Record<string, unknown>): Promise<void> {
  // A failed audit write never turns a denial into an approval, and never hides what was done.
  await writeAdminAudit({ adminActorId: actor, action, status, targetResourceId: target, ipAddress: clientIp(req), detail }).catch(reportLostRecord(action));
}

async function requireSuperAdmin(req: NextApiRequest, res: NextApiResponse, action: string, method: "GET" | "POST", target: string): Promise<AdminSession | null> {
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

/** Sends the call and relays the answer. A write is "not carried out" only when that is certain. */
async function forward(req: NextApiRequest, res: NextApiResponse, session: AdminSession, input: {
  method: "GET" | "POST"; path: string; target: string; body?: unknown; detail?: Record<string, unknown>;
}): Promise<void> {
  const requestId = randomUUID();
  const record = async (status: AuditStatus, detail: Record<string, unknown>) => {
    if (input.method !== "GET") await audit(req, session.keycloakUserId, RECORD, status, input.target, { ...input.detail, ...detail, requestId });
  };
  let answer: { status: number; body: unknown };
  try {
    answer = await dispatchFinanceCommand({ method: input.method, path: input.path, session, body: input.body, requestId });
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
    if (input.method === "GET" || err instanceof FinanceCommandUnavailable || err instanceof OperatorTokenUnavailable) {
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

export async function handleReleasedAllocations(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  const session = await requireSuperAdmin(req, res, LIST, "GET", "released-allocations");
  if (!session) return;
  const { after, includeSettled, earlierRuleOnly } = req.query;
  if (after !== undefined && !isMarketUuid(after)) {
    res.status(400).json({ code: "VALIDATION", message: "after must be a UUID" });
    return;
  }
  const params = new URLSearchParams();
  if (includeSettled === "true") params.set("includeSettled", "true");
  if (earlierRuleOnly === "true") params.set("earlierRuleOnly", "true");
  if (after) params.set("after", after);
  const query = params.toString();
  await forward(req, res, session, { method: "GET", path: `/released-allocations${query ? `?${query}` : ""}`, target: "released-allocations" });
}

export async function handleReleaseCause(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  const id = isMarketUuid(req.query.allocationId) ? req.query.allocationId.toLowerCase() : null;
  const session = await requireSuperAdmin(req, res, RECORD, "POST", id ?? "released-allocations");
  if (!session) return;
  const body = marketObject(req.body);
  if (!id || !body) {
    res.status(400).json({ code: "VALIDATION", message: "An allocation id and a JSON body are required" });
    return;
  }
  // Only the documented fields; the service checks their content and answers with its own codes.
  const { cause, reason, evidenceReference, expectedCauseId } = body;
  await forward(req, res, session, {
    method: "POST", path: `/released-allocations/${id}/cause`, target: id,
    body: { cause, reason, evidenceReference, expectedCauseId },
    // The reason and the evidence stand in the service's own record, not twice.
    detail: { cause: (RELEASE_CAUSES as readonly unknown[]).includes(cause) ? cause : "invalid" },
  });
}
