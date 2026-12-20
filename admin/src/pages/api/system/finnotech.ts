import type { NextApiRequest, NextApiResponse } from "next";
import { writeAdminAudit } from "../../../lib/admin-audit";
import { requireExplicitPermission } from "../../../lib/admin-permission-gate";
import { withFinnotechReadiness } from "../../../lib/finnotech-readiness";
import { FINNOTECH_MANAGE } from "../../../lib/admin-rbac";
import {
  FINNOTECH_SERVICE_KEYS,
  getFinnotechPublicSettings,
  publicFinnotechError,
  updateFinnotechSettings,
  type FinnotechEnvironment,
  type FinnotechServiceKey,
} from "../../../lib/finnotech-settings";
import { clearFinnotechTokenCache } from "../../../lib/finnotech-token";
import { adminMutationOriginAllowed, clientIp, requireSession } from "../../../lib/http";

function httpsRequest(req: NextApiRequest): boolean {
  const forwarded = req.headers["x-forwarded-proto"];
  const proto = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  if (proto?.split(",")[0]?.trim() === "https") return true;
  return Boolean((req.socket as { encrypted?: boolean }).encrypted);
}

function serviceFlag(value: unknown): boolean {
  return value === true;
}

/**
 * Finnotech non-secret settings and write-only client secret (D-139).
 * Responses never include the secret, access token, refresh token, or raw national ID.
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
  const gate = await requireExplicitPermission(session, FINNOTECH_MANAGE);
  if (!gate.ok) {
    await writeAdminAudit({
      adminActorId: session.keycloakUserId,
      action: "admin.finnotech.denied",
      status: "denied",
      targetResourceId: "finnotech:default",
      ipAddress: clientIp(req),
      detail: { permission: FINNOTECH_MANAGE, reason: gate.code },
    });
    res.status(gate.status).json({ code: gate.code, message: gate.message });
    return;
  }

  if (req.method === "GET") {
    try {
      res.status(200).json(await withFinnotechReadiness(await getFinnotechPublicSettings()));
    } catch (err) {
      const pub = publicFinnotechError(err);
      res.status(pub.status).json({ code: pub.code, message: pub.message });
    }
    return;
  }

  if (req.method === "PUT") {
    if (!httpsRequest(req)) {
      res.status(400).json({
        code: "SECURE_CHANNEL_REQUIRED",
        message: "مدیریت اعتبارنامه فین‌تک فقط روی HTTPS انجام می‌شود.",
      });
      return;
    }
    if (!adminMutationOriginAllowed(req)) {
      res.status(403).json({
        code: "CSRF_REJECTED",
        message: "درخواست ذخیره از مبدأ نامعتبر رد شد.",
      });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const servicesIn = (body.services || {}) as Partial<Record<FinnotechServiceKey, unknown>>;
    const services = {} as Record<FinnotechServiceKey, boolean>;
    for (const key of FINNOTECH_SERVICE_KEYS) {
      services[key] = serviceFlag(servicesIn[key]);
    }
    const environment = body.environment;
    try {
      const updated = await updateFinnotechSettings({
        actorId: session.keycloakUserId,
        ipAddress: clientIp(req) ?? undefined,
        clientId: String(body.clientId ?? ""),
        nid: typeof body.nid === "string" ? body.nid : undefined,
        environment:
          environment === "production" || environment === "sandbox"
            ? (environment as FinnotechEnvironment)
            : "",
        host: typeof body.host === "string" ? body.host : undefined,
        secret: typeof body.secret === "string" ? body.secret : undefined,
        smsFrom: typeof body.smsFrom === "string" ? body.smsFrom : undefined,
        templateId: typeof body.templateId === "string" ? body.templateId : undefined,
        services,
        expectedVersion:
          typeof body.configVersion === "number"
            ? body.configVersion
            : typeof body.credentialVersion === "number"
              ? body.credentialVersion
              : undefined,
      });
      clearFinnotechTokenCache();
      res.status(200).json(await withFinnotechReadiness(updated));
    } catch (err) {
      await writeAdminAudit({
        adminActorId: session.keycloakUserId,
        action: "admin.finnotech.update",
        status: "failure",
        targetResourceId: "finnotech:default",
        ipAddress: clientIp(req),
        detail: { reason: err instanceof Error ? err.message : "unknown" },
      });
      const pub = publicFinnotechError(err);
      res.status(pub.status).json({ code: pub.code, message: pub.message });
    }
    return;
  }

  res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
}
