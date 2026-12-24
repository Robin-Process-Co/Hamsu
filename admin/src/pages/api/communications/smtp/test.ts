import type { NextApiRequest, NextApiResponse } from "next";
import { writeAdminAudit } from "../../../../lib/admin-audit";
import { SMTP_MANAGE, sessionHasPermission } from "../../../../lib/admin-rbac";
import {
  publicSmtpError,
  sendSmtpTestEmail,
} from "../../../../lib/admin-smtp";
import { clientIp, requireSession } from "../../../../lib/http";
import { refuseUnconfirmedOperator } from "../../../../lib/operator-refusal";

/**
 * Controlled SMTP test-email (smtp:manage). Uses saved settings + approved secret file.
 * Response never includes passwords or raw provider replies.
 * Acceptance ≠ inbox confirmation; not a queue — synchronous transport attempt.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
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

  const allowed = await sessionHasPermission(session, SMTP_MANAGE);
  if (!allowed) {
    await writeAdminAudit({
      adminActorId: session.keycloakUserId,
      action: "admin.smtp.test.denied",
      status: "denied",
      targetResourceId: "smtp:default",
      ipAddress: clientIp(req),
      detail: { permission: SMTP_MANAGE },
    });
    res.status(403).json({
      code: "FORBIDDEN",
      message: "مجوز صریح smtp:manage لازم است.",
    });
    return;
  }

  if (await refuseUnconfirmedOperator(session, res)) return;

  const body = (req.body || {}) as Record<string, unknown>;
  const to = String(body.to ?? "").trim();
  const result = await sendSmtpTestEmail({
    actorId: session.keycloakUserId,
    ipAddress: clientIp(req),
    to,
  });
  if (!result.accepted) {
    const pub = publicSmtpError(new Error(result.reason));
    res.status(pub.status).json({
      code: pub.code,
      message: pub.message,
      reference_id: result.referenceId,
      // Synchronous transport — never claim queued.
      queued: false,
    });
    return;
  }
  res.status(200).json({
    ok: true,
    accepted: true,
    queued: false,
    reference_id: result.referenceId,
    message:
      "حمل‌ونقل SMTP پیام آزمایشی را پذیرفت. این به‌معنای تحویل به صندوق ورودی یا تأیید ایمیل نیست.",
  });
}
