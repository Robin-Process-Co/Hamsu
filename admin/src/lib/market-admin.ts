import { randomUUID } from "crypto";
import type { NextApiRequest, NextApiResponse } from "next";
import { writeAdminAudit } from "./admin-audit";
import type { AdminSession } from "./admin-auth-service";
import { OUTCOME_UNKNOWN_BODY } from "./command-delivery";
import { requireExplicitPermission } from "./admin-permission-gate";
import { sessionIsSuperAdminSingleton } from "./admin-rbac";
import { adminMutationOriginAllowed, clientIp, requireSession } from "./http";
import { marketCommandService, marketPermissionKey, stageReviewKey, type MarketCommand } from "./market-admin-policy";
import { MarketCommandUnavailable, dispatchMarketCommand, fetchMarketContent } from "./market-command-client";
import { endRefusedOperatorSession, OPERATOR_REFUSED_BODY } from "./operator-refusal";
import { OperatorTokenRefused, OperatorTokenUnavailable } from "./operator-token";
import { stageReviewOpen } from "./stage-review";
import { rejectMainTokenOnAdmin } from "./token-guard";

function bearerClaims(req: NextApiRequest): { iss?: string; azp?: string } | null {
  const auth = req.headers.authorization;
  if (!auth || !/^Bearer\s+/i.test(auth)) return null;
  try {
    const token = auth.replace(/^Bearer\s+/i, "").trim();
    return JSON.parse(Buffer.from(token.split(".")[1] || "", "base64url").toString("utf8") || "{}");
  } catch {
    return null;
  }
}

async function audit(
  actorId: string,
  action: string,
  status: "success" | "failure" | "denied" | "incomplete",
  req: NextApiRequest,
  target: string | undefined,
  detail: Record<string, unknown>,
): Promise<void> {
  try {
    await writeAdminAudit({
      adminActorId: actorId,
      action,
      status,
      targetResourceId: target ?? "marketplace",
      ipAddress: clientIp(req),
      detail,
    });
  } catch {
    // A failed audit write never turns a denial into an approval, and never hides what was done.
    console.error(JSON.stringify({ level: "error", service: "admin-panel", event: "admin_audit_write_failed", action, status, target: target ?? null }));
  }
}

export type MarketAccess = { session: AdminSession; permission: string };

/**
 * Server-side gate for one marketplace command: active Admin session, no Main token,
 * same-origin for writes, an approved permission key for the command, and that key granted
 * to this operator now. A command whose key is still OPEN is refused for every operator; the two of
 * D-362 item 1 are then open to the Super Admin alone, on Stage with the setting on.
 */
export async function requireMarketCommand(
  req: NextApiRequest,
  res: NextApiResponse,
  command: MarketCommand,
  method: "GET" | "POST",
  target?: string,
): Promise<MarketAccess | null> {
  const action = `admin.marketplace.${command}`;
  if (req.method !== method) {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return null;
  }
  const claims = bearerClaims(req);
  if (claims && rejectMainTokenOnAdmin(claims)) {
    await audit("unauthenticated", `${action}.denied`, "denied", req, target, { reason: "main_session" });
    res.status(403).json({ code: "FORBIDDEN", message: "Main-plane tokens are rejected" });
    return null;
  }
  const session = await requireSession(req);
  if (!session) {
    await audit("unauthenticated", `${action}.denied`, "denied", req, target, { reason: "unauthenticated" });
    res.status(401).json({ code: "UNAUTHORIZED", message: "Admin session required" });
    return null;
  }
  if (session.state !== "active") {
    await audit(session.keycloakUserId, `${action}.denied`, "denied", req, target, { reason: "setup_incomplete" });
    res.status(403).json({ code: "SETUP_INCOMPLETE", message: "Complete Admin setup first" });
    return null;
  }
  if (method === "POST" && !adminMutationOriginAllowed(req)) {
    await audit(session.keycloakUserId, `${action}.denied`, "denied", req, target, { reason: "origin_rejected" });
    res.status(403).json({ code: "FORBIDDEN", message: "Cross-origin request rejected" });
    return null;
  }
  const stageKey = stageReviewOpen() ? stageReviewKey(command) : null;
  if (stageKey) {
    let superAdmin = false;
    try {
      superAdmin = await sessionIsSuperAdminSingleton(session);
    } catch {
      res.status(503).json({ code: "PERMISSION_LOOKUP_FAILED", message: "Permission lookup failed" });
      return null;
    }
    if (!superAdmin) {
      await audit(session.keycloakUserId, `${action}.denied`, "denied", req, target, { reason: "not_super_admin_singleton" });
      res.status(403).json({ code: "SUPER_ADMIN_ONLY", message: "Only the Super Admin may use this function" });
      return null;
    }
    return { session, permission: stageKey };
  }
  const permission = marketPermissionKey(command);
  if (!permission) {
    await audit(session.keycloakUserId, `${action}.denied`, "denied", req, target, { reason: "permission_key_not_approved" });
    res.status(403).json({
      code: "PERMISSION_KEY_NOT_APPROVED",
      message: "No approved permission exists for this command yet",
    });
    return null;
  }
  const gate = await requireExplicitPermission(session, permission);
  if (!gate.ok) {
    if (gate.status === 403) {
      await audit(session.keycloakUserId, `${action}.denied`, "denied", req, target, { reason: `missing_${permission}` });
    }
    res.status(gate.status).json({ code: gate.code, message: gate.message });
    return null;
  }
  return { session, permission };
}

/**
 * Forwards an authorized command and relays the service's answer. Writes are audited with
 * their outcome; the Admin backend changes no marketplace data itself (Decision D-059).
 *
 * A write is answered as "not carried out" only for an error that is raised before it is sent. Any
 * other error may have come after it, so its outcome is unknown.
 */
export async function forwardMarketCommand(
  req: NextApiRequest,
  res: NextApiResponse,
  access: MarketAccess,
  command: MarketCommand,
  input: {
    method: "GET" | "POST" | "PATCH" | "PUT";
    path: string;
    body?: unknown;
    target?: string;
    auditDetail?: Record<string, unknown>;
  },
): Promise<void> {
  const action = `admin.marketplace.${command}`;
  const requestId = randomUUID();
  let result: Awaited<ReturnType<typeof dispatchMarketCommand>>;
  try {
    result = await dispatchMarketCommand({
      service: marketCommandService(command),
      method: input.method,
      path: input.path,
      session: access.session,
      sensitive: input.method !== "GET",
      permission: access.permission,
      body: input.body,
      requestId,
    });
  } catch (err) {
    const notSent = err instanceof MarketCommandUnavailable || err instanceof OperatorTokenRefused || err instanceof OperatorTokenUnavailable;
    const unknown = input.method !== "GET" && !notSent;
    if (input.method !== "GET") {
      await audit(access.session.keycloakUserId, action, unknown ? "incomplete" : "failure", req, input.target, {
        ...(input.auditDetail ?? {}),
        reason: unknown ? "outcome_unknown" : err instanceof OperatorTokenRefused ? "operator_token_refused" : "command_unavailable",
        requestId,
      });
    }
    if (err instanceof OperatorTokenRefused) {
      await endRefusedOperatorSession(access.session);
      res.status(401).json(OPERATOR_REFUSED_BODY);
      return;
    }
    if (unknown) {
      res.status(504).json(OUTCOME_UNKNOWN_BODY);
      return;
    }
    res.status(503).json({
      code: err instanceof MarketCommandUnavailable ? err.code : "MARKET_COMMAND_UNAVAILABLE",
      message: "Marketplace commands are unavailable. Nothing was changed.",
    });
    return;
  }
  // The service has answered. Nothing below may turn that answer into another one.
  if (input.method !== "GET") {
    await audit(access.session.keycloakUserId, action, result.status < 300 ? "success" : "failure", req, input.target, {
      ...(input.auditDetail ?? {}),
      serviceStatus: result.status,
      requestId,
    });
  }
  res.status(result.status).json(result.body);
}

/**
 * Relays one clean document to an authorized reviewer as a download. Every request is audited
 * here and in the owning service; the file name is not written to the audit detail.
 */
export async function forwardMarketContent(
  req: NextApiRequest,
  res: NextApiResponse,
  access: MarketAccess,
  command: MarketCommand,
  input: { path: string; target: string },
): Promise<void> {
  const action = `admin.marketplace.${command}.download`;
  const requestId = randomUUID();
  try {
    const result = await fetchMarketContent({
      service: marketCommandService(command),
      path: input.path,
      session: access.session,
      sensitive: true, // The file may hold personal or commercial data (Decision D-161).
      permission: access.permission,
      requestId,
    });
    await audit(access.session.keycloakUserId, action, result.status === 200 ? "success" : "failure", req, input.target, {
      serviceStatus: result.status,
      requestId,
    });
    if (result.status !== 200) {
      res.status(result.status).json(result.body);
      return;
    }
    res.setHeader("Content-Type", result.contentType);
    res.setHeader("Content-Disposition", result.disposition ?? "attachment");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'");
    res.status(200).send(result.bytes);
  } catch (err) {
    await audit(access.session.keycloakUserId, action, "failure", req, input.target, {
      reason: err instanceof OperatorTokenRefused ? "operator_token_refused" : "command_unavailable",
      requestId,
    });
    if (err instanceof OperatorTokenRefused) {
      await endRefusedOperatorSession(access.session);
      res.status(401).json(OPERATOR_REFUSED_BODY);
      return;
    }
    res.status(503).json({
      code: err instanceof MarketCommandUnavailable ? err.code : "MARKET_COMMAND_UNAVAILABLE",
      message: "Marketplace commands are unavailable.",
    });
  }
}
