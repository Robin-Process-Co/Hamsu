import type { NextApiRequest, NextApiResponse } from "next";
import { reportLostRecord, writeAdminAudit } from "../../../lib/admin-audit";
import { SMTP_MANAGE, sessionHasPermission } from "../../../lib/admin-rbac";
import {
  getSmtpPublicSettings,
  publicSmtpError,
  updateSmtpSettings,
} from "../../../lib/admin-smtp";
import { clientIp, requireSession } from "../../../lib/http";
import { refuseUnconfirmedOperator } from "../../../lib/operator-refusal";

/**
 * Admin SMTP connection settings (D-128 / D-129).
 * GET returns non-secret fields + passwordConfigured only.
 * PUT accepts write-only password replacement; secrets never echoed.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const session = await requireSession(req);
  if (!session) {
    res.status(401).json({ code: "UNAUTHORIZED", message: "Admin session required" });
    return;
  }
  if (session.state !== "active") {
    res.status(403).json({ code: "SETUP_INCOMPLETE", message: "Complete Admin setup first" });
    return;
  }

  const allowed = await sessionHasPermission(session, SMTP_MANAGE);
  if (!allowed) {
    await writeAdminAudit({
      adminActorId: session.keycloakUserId,
      action: "admin.smtp.denied",
      status: "denied",
      targetResourceId: "smtp:default",
      ipAddress: clientIp(req),
      detail: { permission: SMTP_MANAGE },
    });
    res.status(403).json({
      code: "FORBIDDEN",
      message: "Explicit smtp:manage permission required",
    });
    return;
  }

  if (req.method === "GET") {
    const settings = await getSmtpPublicSettings();
    res.status(200).json(settings);
    return;
  }

  if (req.method === "PUT") {
    if (await refuseUnconfirmedOperator(session, res)) return;
    const body = (req.body || {}) as Record<string, unknown>;
    try {
      const updated = await updateSmtpSettings({
        actorId: session.keycloakUserId,
        ipAddress: clientIp(req),
        update: {
          host: String(body.host ?? ""),
          port: Number(body.port),
          user: String(body.user ?? ""),
          from: String(body.from ?? ""),
          password:
            typeof body.password === "string" ? body.password : undefined,
        },
      });
      // Write-only: response never includes password even if client sent one.
      res.status(200).json(updated);
    } catch (err) {
      const pub = publicSmtpError(err);
      await writeAdminAudit({
        adminActorId: session.keycloakUserId,
        action: "admin.smtp.update",
        status: pub.code === "SMTP_SAVE_UNCONFIRMED" ? "incomplete" : "failure",
        targetResourceId: "smtp:default",
        ipAddress: clientIp(req),
        detail: { reason: pub.code },
      }).catch(reportLostRecord("admin.smtp.update"));
      res.status(pub.status).json({ code: pub.code, message: pub.message });
    }
    return;
  }

  res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
}
