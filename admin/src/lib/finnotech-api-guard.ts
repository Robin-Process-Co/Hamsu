import type { NextApiRequest, NextApiResponse } from "next";
import { writeAdminAudit } from "./admin-audit";
import { requireExplicitPermission } from "./admin-permission-gate";
import { FINNOTECH_MANAGE } from "./admin-rbac";
import { adminMutationOriginAllowed, clientIp, requireSession } from "./http";
import { refuseUnconfirmedOperator } from "./operator-refusal";

function httpsRequest(req: NextApiRequest): boolean {
  const forwarded = req.headers["x-forwarded-proto"];
  const proto = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  if (proto?.split(",")[0]?.trim() === "https") return true;
  return Boolean((req.socket as { encrypted?: boolean }).encrypted);
}

export type FinnotechActor = { actorId: string; ipAddress: string | undefined; session: Awaited<ReturnType<typeof requireSession>> };

/**
 * Shared gate for every `/api/system/finnotech*` route (D-139, TASK 11B): active Admin session,
 * explicit `finnotech:manage` (denials audited), and for mutations HTTPS plus the same-origin
 * CSRF check. Returns null after it has written the refusal.
 */
export async function guardFinnotechRequest(
  req: NextApiRequest,
  res: NextApiResponse,
  options: { mutation: boolean },
): Promise<FinnotechActor | null> {
  const session = await requireSession(req);
  if (!session) {
    res.status(401).json({ code: "UNAUTHORIZED", message: "Admin session required" });
    return null;
  }
  if (session.state !== "active") {
    res.status(403).json({ code: "SETUP_INCOMPLETE", message: "Complete Admin setup first" });
    return null;
  }
  const gate = await requireExplicitPermission(session, FINNOTECH_MANAGE);
  if (!gate.ok) {
    await writeAdminAudit({
      adminActorId: session.keycloakUserId,
      action: "admin.finnotech.denied",
      status: "denied",
      targetResourceId: "finnotech:default",
      ipAddress: clientIp(req),
      detail: { permission: FINNOTECH_MANAGE, reason: gate.code, route: req.url?.split("?")[0] ?? null },
    }).catch(() => undefined);
    res.status(gate.status).json({ code: gate.code, message: gate.message });
    return null;
  }
  if (options.mutation) {
    if (!httpsRequest(req)) {
      res.status(400).json({
        code: "SECURE_CHANNEL_REQUIRED",
        message: "مدیریت اعتبارنامه فین‌تک فقط روی HTTPS انجام می‌شود.",
      });
      return null;
    }
    if (!adminMutationOriginAllowed(req)) {
      res.status(403).json({ code: "CSRF_REJECTED", message: "درخواست از مبدأ نامعتبر رد شد." });
      return null;
    }
    if (await refuseUnconfirmedOperator(session, res)) return null;
  }
  return { actorId: session.keycloakUserId, ipAddress: clientIp(req) ?? undefined, session };
}
