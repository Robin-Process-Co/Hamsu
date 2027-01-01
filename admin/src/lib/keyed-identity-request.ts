import type { NextApiRequest, NextApiResponse } from "next";
import { writeAdminAudit } from "./admin-audit";
import type { AdminSession } from "./admin-auth-service";
import { requireExplicitPermission } from "./admin-permission-gate";
import { CommandOutcomeUnknown, OUTCOME_UNKNOWN_BODY } from "./command-delivery";
import { bearerClaims } from "./config-admin";
import { adminMutationOriginAllowed, clientIp, requireSession } from "./http";
import { KycCommandUnavailable, sendIdentityCommand } from "./kyc-command-client";
import { reportLostAudit } from "./kyc-review";
import { endRefusedOperatorSession, OPERATOR_REFUSED_BODY } from "./operator-refusal";
import { OperatorTokenRefused } from "./operator-token";
import { rejectMainTokenOnAdmin } from "./token-guard";

export type KeyedOperation = {
  action: string;
  /** One of these is enough; the one that the operator holds is stated to identity-service. */
  permissions: readonly string[];
  target: string;
  /** Below /internal/identity/ of identity-service, with its query. */
  path: string;
  /** Only the documented fields; identity-service checks their content. Left out for a read. */
  body?: Record<string, unknown>;
  /** What the audit record says besides the outcome. Never what somebody wrote. */
  detail?: Record<string, unknown>;
  /** The message when nothing was sent. */
  unavailable: string;
  /** Adds to a successful answer what this operator may do. For the buttons only; every operation checks again. */
  extend?: (session: AdminSession) => Promise<Record<string, unknown>>;
};

/** The fields of the browser's request that the operation has. An absent one stays absent, so identity-service refuses it. */
export function chosenFields(body: unknown, fields: readonly string[]): Record<string, unknown> {
  const given = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  return Object.fromEntries(fields.filter((name) => Object.prototype.hasOwnProperty.call(given, name)).map((name) => [name, given[name]]));
}

/**
 * An identity function with a permission key: active Admin session, same origin for changes and the permission of the
 * operation, checked now. Who may decide on which record is decided by identity-service.
 */
export async function keyedIdentityRequest(req: NextApiRequest, res: NextApiResponse, operation: KeyedOperation): Promise<void> {
  const { action, target, body, detail = {} } = operation;
  const record = (actorId: string, name: string, status: "success" | "failure" | "denied" | "incomplete", said: Record<string, unknown>) =>
    writeAdminAudit({ adminActorId: actorId, action: name, status, targetResourceId: target, ipAddress: clientIp(req), detail: said })
      .catch(reportLostAudit(name, target, status));
  const deny = async (actorId: string, status: number, code: string, message: string, reason: string) => {
    await record(actorId, `${action}.denied`, "denied", { reason });
    res.status(status).json({ code, message });
  };

  const claims = bearerClaims(req);
  if (claims && rejectMainTokenOnAdmin(claims)) return deny("unauthenticated", 403, "FORBIDDEN", "Main-plane tokens are rejected", "main_session");
  const session: AdminSession | null = await requireSession(req);
  if (!session) return deny("unauthenticated", 401, "UNAUTHORIZED", "Admin session required", "unauthenticated");
  const actor = session.keycloakUserId;
  if (session.state !== "active") return deny(actor, 403, "SETUP_INCOMPLETE", "Complete Admin setup first", "setup_incomplete");
  if (req.method === "POST" && !adminMutationOriginAllowed(req)) return deny(actor, 403, "FORBIDDEN", "Cross-origin request rejected", "origin_rejected");
  let permission: string | null = null;
  for (const key of operation.permissions) {
    const gate = await requireExplicitPermission(session, key);
    if (gate.ok) {
      permission = key;
      break;
    }
    if (gate.status !== 403) {
      res.status(gate.status).json({ code: gate.code, message: gate.message });
      return;
    }
  }
  if (!permission) {
    const needed = operation.permissions.join(" or ");
    return deny(actor, 403, "FORBIDDEN", `Explicit ${needed} permission required`, `missing_${operation.permissions.join("_or_")}`);
  }

  const url = `${(process.env.IDENTITY_SUPPORT_API_BASE || "http://identity-service:3001").replace(/\/$/, "")}/internal/identity/${operation.path}`;
  try {
    const answer = await sendIdentityCommand(session, url, { method: body ? "POST" : "GET", permission, body, sensitive: Boolean(body) });
    const ok = answer.status < 300;
    const refusal = (answer.body as { code?: unknown } | null)?.code;
    await record(actor, action, ok ? "success" : "failure", {
      identityStatus: answer.status, ...detail, ...(!ok && typeof refusal === "string" ? { reason: refusal } : {}),
    });
    res.status(answer.status).json(ok && operation.extend ? { ...(answer.body as object), ...(await operation.extend(session)) } : answer.body);
  } catch (err) {
    const unknown = err instanceof CommandOutcomeUnknown;
    await record(actor, action, unknown ? "incomplete" : "failure", {
      ...detail, reason: unknown ? "outcome_unknown" : err instanceof OperatorTokenRefused ? "operator_token_refused" : "command_unavailable",
    });
    if (err instanceof OperatorTokenRefused) {
      await endRefusedOperatorSession(session);
      res.status(401).json(OPERATOR_REFUSED_BODY);
      return;
    }
    if (unknown) {
      res.status(504).json(OUTCOME_UNKNOWN_BODY);
      return;
    }
    res.status(503).json({ code: err instanceof KycCommandUnavailable ? err.code : "KYC_COMMAND_UNAVAILABLE", message: operation.unavailable });
  }
}

/** Whether the operator holds this key now. */
export const holds = async (session: AdminSession, key: string): Promise<boolean> => (await requireExplicitPermission(session, key)).ok;
