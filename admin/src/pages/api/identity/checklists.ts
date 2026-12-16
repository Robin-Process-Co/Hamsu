import type { NextApiRequest, NextApiResponse } from "next";
import { writeAdminAudit } from "../../../lib/admin-audit";
import {
  getChecklistSettings,
  updateChecklistSettings,
} from "../../../lib/admin-kyc-settings";
import { sessionIsSuperAdminSingleton } from "../../../lib/admin-rbac";
import { clientIp, requireSession } from "../../../lib/http";

/** Versioned required-document checklists per identity type. */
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

  const isSa = await sessionIsSuperAdminSingleton(session);
  if (!isSa) {
    await writeAdminAudit({
      adminActorId: session.keycloakUserId,
      action: "admin.kyc.checklist.denied",
      status: "denied",
      targetResourceId: "document_checklist:default",
      ipAddress: clientIp(req),
    });
    res.status(403).json({
      code: "FORBIDDEN",
      message: "Document checklist settings require singleton Super Admin",
    });
    return;
  }

  if (req.method === "GET") {
    res.status(200).json(await getChecklistSettings());
    return;
  }

  if (req.method === "PUT") {
    const body = (req.body || {}) as Record<string, unknown>;
    const asList = (v: unknown) =>
      Array.isArray(v) ? v.map((x) => String(x)) : [];
    const updated = await updateChecklistSettings({
      actorId: session.keycloakUserId,
      ipAddress: clientIp(req),
      naturalPerson: asList(body.naturalPerson),
      legalEntity: asList(body.legalEntity),
      foreign: asList(body.foreign),
      publish: Boolean(body.publish),
    });
    res.status(200).json(updated);
    return;
  }

  res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
}
