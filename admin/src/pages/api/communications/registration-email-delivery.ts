import type { NextApiRequest, NextApiResponse } from "next";
import { writeAdminAudit } from "../../../lib/admin-audit";
import {
  REGISTRATION_EMAIL_DELIVERY_VIEW,
  sessionHasPermission,
} from "../../../lib/admin-rbac";
import { listRegistrationEmailDeliveryAttempts } from "../../../lib/registration-email-delivery";
import { clientIp, requireSession } from "../../../lib/http";

/**
 * Registration verification-email delivery report (D-133).
 * Authorization is enforced here before any identity DB read.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return;
  }

  const session = await requireSession(req);
  if (!session) {
    res.status(401).json({ code: "UNAUTHORIZED", message: "Admin session required" });
    return;
  }
  if (session.state !== "active") {
    res.status(403).json({ code: "SETUP_INCOMPLETE", message: "Complete Admin setup first" });
    return;
  }

  const allowed = await sessionHasPermission(session, REGISTRATION_EMAIL_DELIVERY_VIEW);
  if (!allowed) {
    await writeAdminAudit({
      adminActorId: session.keycloakUserId,
      action: "admin.registration_email_delivery.denied",
      status: "denied",
      targetResourceId: "registration_email_delivery",
      ipAddress: clientIp(req),
      detail: { permission: REGISTRATION_EMAIL_DELIVERY_VIEW },
    });
    res.status(403).json({
      code: "FORBIDDEN",
      message: "Explicit registration_email_delivery:view permission required",
    });
    return;
  }

  const limit = Number(req.query.limit ?? 50);
  const offset = Number(req.query.offset ?? 0);

  try {
    const page = await listRegistrationEmailDeliveryAttempts({
      limit: Number.isFinite(limit) ? limit : 50,
      offset: Number.isFinite(offset) ? offset : 0,
    });
    res.status(200).json({
      items: page.items,
      total: page.total,
      limit: Math.max(1, Math.min(Number.isFinite(limit) ? limit : 50, 100)),
      offset: Math.max(0, Number.isFinite(offset) ? offset : 0),
      // Semantics reminder for clients — not inbox confirmation or verification.
      semantics: {
        smtp_accepted:
          "SMTP transport accepted the message; not confirmed inbox delivery or email verification",
      },
    });
  } catch (err) {
    const code = err instanceof Error ? err.message : "LIST_FAILED";
    if (code === "IDENTITY_DATABASE_READ_URL_UNCONFIGURED" || code === "IDENTITY_DATABASE_READ_ROLE_NOT_READONLY") {
      res.status(503).json({
        code,
        message: "Identity database read path is not configured for this report",
      });
      return;
    }
    res.status(500).json({ code: "LIST_FAILED", message: "Unable to load delivery report" });
  }
}
