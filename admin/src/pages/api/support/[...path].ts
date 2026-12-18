import type { NextApiRequest, NextApiResponse } from "next";
import { writeAdminAudit } from "../../../lib/admin-audit";
import type { AdminSession } from "../../../lib/admin-auth-service";
import { KYC_DECIDE, resolveAdminPermissions, sessionHasPermission } from "../../../lib/admin-rbac";
import {
  dispatchFinalKycDecision,
  finalKycCommandFromSession,
  KycCommandUnavailable,
} from "../../../lib/kyc-command-client";
import { clientIp, requireSession } from "../../../lib/http";
import { rejectMainTokenOnAdmin } from "../../../lib/token-guard";
import {
  identitySupportFetch,
  supportPathRequiresKycDecide,
} from "../../../lib/support-api";

/**
 * Admin BFF for `/api/v1/identity/support/*` (architecture.md §8.5).
 * Requires completed Admin setup session (D-130) and rejects main-plane tokens.
 * Final decide checks current Admin RBAC, then calls identity with the
 * service client (D-141). Restricted evidence still requires kyc:decide.
 * Browser operator ids and permission headers are not authority.
 */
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
  if (method === "POST" && /(^|\/)decide$/.test(suffix.replace(/^\/+|\/+$/g, ""))) {
    await handleFinalKycDecision(req, res, session);
    return;
  }

  const auth = req.headers.authorization;
  const token =
    auth && /^Bearer\s+/i.test(auth)
      ? auth.replace(/^Bearer\s+/i, "").trim()
      : session.accessToken;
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

  if (supportPathRequiresKycDecide(suffix, method)) {
    const allowed = await sessionHasPermission(session, KYC_DECIDE);
    if (!allowed) {
      await writeAdminAudit({
        adminActorId: session.keycloakUserId,
        action: "admin.kyc.decide_or_evidence.denied",
        status: "denied",
        targetResourceId: suffix,
        ipAddress: clientIp(req),
        detail: { permission: KYC_DECIDE, method },
      });
      res.status(403).json({
        code: "FORBIDDEN",
        message: "Explicit kyc:decide required for final decisions and restricted evidence",
      });
      return;
    }
  }

  const query = { ...req.query };
  delete query.path;
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const v of value) qs.append(key, String(v));
    } else {
      qs.append(key, String(value));
    }
  }
  const q = qs.toString();
  const target = `/api/v1/identity/support/${suffix}${q ? `?${q}` : ""}`;
  try {
    const result = await identitySupportFetch(target, {
      method,
      token,
      body: method === "GET" || method === "HEAD" ? undefined : req.body,
    });
    if (
      method === "POST" &&
      supportPathRequiresKycDecide(suffix, method) &&
      result.status >= 200 &&
      result.status < 300
    ) {
      await writeAdminAudit({
        adminActorId: session.keycloakUserId,
        action: "admin.kyc.decide",
        status: "success",
        targetResourceId: suffix,
        ipAddress: clientIp(req),
        detail: {
          // Outcomes only — never document/biometric payloads.
          outcome:
            typeof (result.body as { outcome?: unknown })?.outcome === "string"
              ? (result.body as { outcome: string }).outcome
              : undefined,
        },
      });
    }
    res.status(result.status).json(result.body);
  } catch {
    res.status(503).json({
      code: "ADMIN_IDP_OR_IDENTITY_UNAVAILABLE",
      message: "Support command API unreachable or Admin IdP not ready",
    });
  }
}

async function handleFinalKycDecision(
  req: NextApiRequest,
  res: NextApiResponse,
  session: AdminSession,
): Promise<void> {
  let allowed = false;
  try {
    const permissions = await resolveAdminPermissions(session);
    allowed = permissions.includes(KYC_DECIDE);
  } catch {
    res.status(503).json({
      code: "KYC_DECIDE_UNAVAILABLE",
      message: "Current kyc:decide could not be verified",
    });
    return;
  }
  if (!allowed) {
    try {
      await writeAdminAudit({
        adminActorId: session.keycloakUserId,
        action: "admin.kyc.decide.denied",
        status: "denied",
        targetResourceId: "verification/decide",
        ipAddress: clientIp(req),
        detail: { permission: KYC_DECIDE },
      });
    } catch {
      // A failed denial audit must not dispatch the command.
    }
    res.status(403).json({
      code: "KYC_DECIDE_DENIED",
      message: "Explicit kyc:decide required for final decisions",
    });
    return;
  }

  let command;
  try {
    command = finalKycCommandFromSession(session.keycloakUserId, req.body);
  } catch (err) {
    if (err instanceof KycCommandUnavailable) {
      res.status(503).json({ code: err.code, message: err.message });
      return;
    }
    res.status(400).json({
      code: "VALIDATION",
      message: "Case, outcome, and reason are required",
    });
    return;
  }

  try {
    const result = await dispatchFinalKycDecision(command);
    if (result.status === 401 || result.status === 403) {
      res.status(503).json({
        code: "KYC_COMMAND_CALLER_REJECTED",
        message: "Identity rejected the Admin command caller",
      });
      return;
    }
    if (result.status >= 200 && result.status < 300) {
      const outcome = (result.body as { outcome?: unknown } | null)?.outcome;
      try {
        await writeAdminAudit({
          adminActorId: session.keycloakUserId,
          action: "admin.kyc.decide",
          status: "success",
          targetResourceId: command.verificationCaseId,
          ipAddress: clientIp(req),
          detail: { outcome: typeof outcome === "string" ? outcome : undefined },
        });
      } catch {
        // The identity decision already committed. Do not hide that from the caller.
      }
    }
    res.status(result.status).json(result.body);
  } catch (err) {
    res.status(503).json({
      code: "KYC_COMMAND_UNAVAILABLE",
      message:
        err instanceof KycCommandUnavailable
          ? err.message
          : "Identity KYC command endpoint is unreachable",
    });
  }
}
