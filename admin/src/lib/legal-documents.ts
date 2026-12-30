import type { NextApiRequest, NextApiResponse } from "next";
import { writeAdminAudit } from "./admin-audit";
import type { AdminSession } from "./admin-auth-service";
import { approvesAlone } from "./approval-mode";
import { requireExplicitPermission } from "./admin-permission-gate";
import { CommandOutcomeUnknown, OUTCOME_UNKNOWN_BODY } from "./command-delivery";
import { bearerClaims } from "./config-admin";
import { adminMutationOriginAllowed, clientIp, requireSession } from "./http";
import { KycCommandUnavailable, sendIdentityCommand } from "./kyc-command-client";
import { reportLostAudit } from "./kyc-review";
import { endRefusedOperatorSession, OPERATOR_REFUSED_BODY } from "./operator-refusal";
import { OperatorTokenRefused } from "./operator-token";
import { firstQueryValue, isUuid } from "./parties-query";
import { LEGAL_TEXT_MANAGE, LEGAL_TEXT_PUBLISH, LEGAL_TEXT_VIEW } from "./permission-registry";
import { rejectMainTokenOnAdmin } from "./token-guard";

type Operation = { action: string; permission: string; query?: readonly string[]; fields?: readonly string[] };

/** What the browser may ask for. The rest of a request is not passed on; identity-service checks the values. */
const OPERATIONS: Record<string, Operation> = {
  "GET ": { action: "admin.legal.list", permission: LEGAL_TEXT_VIEW },
  "GET versions": { action: "admin.legal.versions", permission: LEGAL_TEXT_VIEW, query: ["kind"] },
  "GET text": { action: "admin.legal.text", permission: LEGAL_TEXT_VIEW, query: ["kind", "version"] },
  "GET acceptance-report": { action: "admin.legal.report", permission: LEGAL_TEXT_VIEW },
  "GET drafts": { action: "admin.legal.draft", permission: LEGAL_TEXT_VIEW, query: ["revision"] },
  "POST save": {
    action: "admin.legal.save", permission: LEGAL_TEXT_MANAGE, fields: ["kind", "draftId", "baseRevision", "content", "validFrom", "requiresAcceptance", "changeNote"],
  },
  "POST submit": { action: "admin.legal.submit", permission: LEGAL_TEXT_MANAGE, fields: ["draftId", "revision"] },
  "POST return": { action: "admin.legal.return", permission: LEGAL_TEXT_PUBLISH, fields: ["draftId", "revision", "reason"] },
  "POST publish": {
    action: "admin.legal.publish", permission: LEGAL_TEXT_PUBLISH, fields: ["draftId", "revision", "approvalReference", "legalReviewReference"],
  },
};

const base = () => `${(process.env.IDENTITY_SUPPORT_API_BASE || "http://identity-service:3001").replace(/\/$/, "")}/internal/identity/legal-documents`;

/** The fields of the browser's request that the operation has. An absent one stays absent, so identity-service refuses it. */
function chosen(body: unknown, fields: readonly string[]): Record<string, unknown> {
  const given = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  return Object.fromEntries(fields.filter((name) => Object.prototype.hasOwnProperty.call(given, name)).map((name) => [name, given[name]]));
}

/**
 * Admin route of the legal documents (D-347): active Admin session, same origin for changes and the one permission of the
 * operation, checked now. Who may publish which draft is decided by identity-service.
 */
export async function legalDocumentRequest(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  const parts = ([] as string[]).concat(req.query.path ?? []);
  const draftId = req.method === "GET" && parts.length === 2 && parts[0] === "drafts" && isUuid(parts[1]) ? parts[1] : null;
  const name = `${req.method} ${draftId ? "drafts" : parts.join("/")}`;
  const operation = Object.prototype.hasOwnProperty.call(OPERATIONS, name) ? OPERATIONS[name] : null;
  if (!operation || (name === "GET drafts" && !draftId)) {
    res.status(404).json({ code: "NOT_FOUND", message: "This operation does not exist" });
    return;
  }
  const body = operation.fields ? chosen(req.body, operation.fields) : undefined;
  const target = draftId ?? (typeof body?.draftId === "string" && isUuid(body.draftId) ? body.draftId : "legal_document");
  const record = (actorId: string, action: string, status: "success" | "failure" | "denied" | "incomplete", detail: Record<string, unknown>) =>
    writeAdminAudit({ adminActorId: actorId, action, status, targetResourceId: target, ipAddress: clientIp(req), detail })
      .catch(reportLostAudit(action, target, status));
  const deny = async (actorId: string, status: number, code: string, message: string, reason: string) => {
    await record(actorId, `${operation.action}.denied`, "denied", { reason });
    res.status(status).json({ code, message });
  };

  const claims = bearerClaims(req);
  if (claims && rejectMainTokenOnAdmin(claims)) return deny("unauthenticated", 403, "FORBIDDEN", "Main-plane tokens are rejected", "main_session");
  const session: AdminSession | null = await requireSession(req);
  if (!session) return deny("unauthenticated", 401, "UNAUTHORIZED", "Admin session required", "unauthenticated");
  const actor = session.keycloakUserId;
  if (session.state !== "active") return deny(actor, 403, "SETUP_INCOMPLETE", "Complete Admin setup first", "setup_incomplete");
  if (req.method === "POST" && !adminMutationOriginAllowed(req)) return deny(actor, 403, "FORBIDDEN", "Cross-origin request rejected", "origin_rejected");
  const gate = await requireExplicitPermission(session, operation.permission);
  if (!gate.ok) {
    if (gate.status === 403) return deny(actor, 403, gate.code, gate.message, `missing_${operation.permission}`);
    res.status(gate.status).json({ code: gate.code, message: gate.message });
    return;
  }

  const asked = new URLSearchParams();
  for (const key of operation.query ?? []) {
    const value = firstQueryValue(req.query[key]);
    if (value) asked.set(key, value);
  }
  const url = [base(), ...(draftId ? ["drafts", draftId] : parts)].join("/") + (asked.size > 0 ? `?${asked}` : "");
  try {
    const answer = await sendIdentityCommand(session, url, {
      method: body ? "POST" : "GET", permission: operation.permission, body, sensitive: Boolean(body),
    });
    const ok = answer.status < 300;
    const refusal = (answer.body as { code?: unknown } | null)?.code;
    await record(actor, operation.action, ok ? "success" : "failure", {
      identityStatus: answer.status, ...(typeof body?.kind === "string" ? { kind: body.kind.slice(0, 40) } : {}),
      ...(typeof body?.revision === "number" ? { revision: body.revision } : {}), ...(!ok && typeof refusal === "string" ? { reason: refusal } : {}),
    });
    if (ok && name === "GET ") {
      // For the buttons only; every operation checks again.
      const [mayWrite, mayPublish] = await Promise.all([LEGAL_TEXT_MANAGE, LEGAL_TEXT_PUBLISH].map(async (key) => (await requireExplicitPermission(session, key)).ok));
      const alone = mayPublish && (await approvesAlone(session, "legal_text"));
      res.status(answer.status).json({ ...(answer.body as object), mayWrite, mayPublish, approvesAlone: alone });
      return;
    }
    res.status(answer.status).json(answer.body);
  } catch (err) {
    const unknown = err instanceof CommandOutcomeUnknown;
    await record(actor, operation.action, unknown ? "incomplete" : "failure", {
      reason: unknown ? "outcome_unknown" : err instanceof OperatorTokenRefused ? "operator_token_refused" : "command_unavailable",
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
    res.status(503).json({
      code: err instanceof KycCommandUnavailable ? err.code : "KYC_COMMAND_UNAVAILABLE", message: "The legal documents are unavailable. Nothing was changed.",
    });
  }
}
