import type { NextApiRequest, NextApiResponse } from "next";
import { writeAdminAudit } from "../../../lib/admin-audit";
import {
  FINNOTECH_CAPABILITY_CATALOG,
  getProviderSettings,
  updateProviderSettings,
} from "../../../lib/admin-kyc-settings";
import { sessionIsSuperAdminSingleton } from "../../../lib/admin-rbac";
import { clientIp, requireSession } from "../../../lib/http";

/**
 * Versioned verification-provider settings (Finnotech enablement scopes).
 * Publish restricted to singleton Super Admin until OPEN config-admin key exists.
 * No KYC bypass flag is exposed.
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

  const isSa = await sessionIsSuperAdminSingleton(session);
  if (!isSa) {
    await writeAdminAudit({
      adminActorId: session.keycloakUserId,
      action: "admin.kyc.provider.denied",
      status: "denied",
      targetResourceId: "verification_provider:default",
      ipAddress: clientIp(req),
    });
    res.status(403).json({
      code: "FORBIDDEN",
      message: "Verification provider settings require singleton Super Admin",
    });
    return;
  }

  if (req.method === "GET") {
    const settings = await getProviderSettings();
    res.status(200).json({
      ...settings,
      capabilityCatalog: FINNOTECH_CAPABILITY_CATALOG,
    });
    return;
  }

  if (req.method === "PUT") {
    const body = (req.body || {}) as Record<string, unknown>;
    const caps = Array.isArray(body.enabledCapabilities)
      ? body.enabledCapabilities.map((c) => String(c))
      : [];
    const updated = await updateProviderSettings({
      actorId: session.keycloakUserId,
      ipAddress: clientIp(req),
      enabledCapabilities: caps,
      publish: Boolean(body.publish),
    });
    res.status(200).json({
      ...updated,
      capabilityCatalog: FINNOTECH_CAPABILITY_CATALOG,
    });
    return;
  }

  res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
}
