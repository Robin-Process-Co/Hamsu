import type { NextApiRequest, NextApiResponse } from "next";
import { writeAdminAudit } from "../../../lib/admin-audit";
import { getSlaSettings, updateSlaSettings } from "../../../lib/admin-kyc-settings";
import { sessionIsSuperAdminSingleton } from "../../../lib/admin-rbac";
import { clientIp, requireSession } from "../../../lib/http";

/**
 * Verification SLA configuration visibility.
 * Does not invent timers, pause rules, or escalation recipients when unset.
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

  if (req.method === "GET") {
    res.status(200).json(await getSlaSettings());
    return;
  }

  if (req.method === "PUT") {
    const isSa = await sessionIsSuperAdminSingleton(session);
    if (!isSa) {
      await writeAdminAudit({
        adminActorId: session.keycloakUserId,
        action: "admin.kyc.sla.denied",
        status: "denied",
        targetResourceId: "verification_sla:default",
        ipAddress: clientIp(req),
      });
      res.status(403).json({
        code: "FORBIDDEN",
        message: "SLA settings require singleton Super Admin",
      });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    let durationHours: number | null = null;
    if (body.durationHours === null || body.durationHours === "" || body.durationHours === undefined) {
      durationHours = null;
    } else {
      durationHours = Number(body.durationHours);
    }
    try {
      const updated = await updateSlaSettings({
        actorId: session.keycloakUserId,
        ipAddress: clientIp(req),
        durationHours,
        clockStartEvent:
          typeof body.clockStartEvent === "string" && body.clockStartEvent.trim()
            ? body.clockStartEvent.trim()
            : null,
        publish: Boolean(body.publish),
      });
      res.status(200).json(updated);
    } catch (err) {
      const code = err instanceof Error ? err.message : "SLA_UPDATE_FAILED";
      res.status(400).json({
        code,
        message: code === "SLA_DURATION_INVALID" ? "SLA duration must be a positive number or null" : "Unable to update SLA",
      });
    }
    return;
  }

  res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
}
