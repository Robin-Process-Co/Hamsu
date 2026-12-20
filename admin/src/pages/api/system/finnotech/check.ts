import type { NextApiRequest, NextApiResponse } from "next";
import { writeAdminAudit } from "../../../../lib/admin-audit";
import { requireExplicitPermission } from "../../../../lib/admin-permission-gate";
import { FINNOTECH_MANAGE } from "../../../../lib/admin-rbac";
import {
  FINNOTECH_VERIFIED_SCOPES,
  loadFinnotechSecrets,
  publicFinnotechError,
} from "../../../../lib/finnotech-settings";
import { finnotechCheckMessage, recordFinnotechServiceCheck } from "../../../../lib/finnotech-readiness";
import { checkFinnotechCredential } from "../../../../lib/finnotech-token";
import { adminMutationOriginAllowed, clientIp, requireSession } from "../../../../lib/http";

function httpsRequest(req: NextApiRequest): boolean {
  const forwarded = req.headers["x-forwarded-proto"];
  const proto = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  if (proto?.split(",")[0]?.trim() === "https") return true;
  return Boolean((req.socket as { encrypted?: boolean }).encrypted);
}

/** Token-endpoint check only. Does not call Shahkar, SMS, KYC, or KYB operations. */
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
      message: "درخواست بررسی از مبدأ نامعتبر رد شد.",
    });
    return;
  }
  const scope = String((req.body as { scope?: unknown } | undefined)?.scope ?? "");
  if (!FINNOTECH_VERIFIED_SCOPES.includes(scope)) {
    res.status(400).json({ code: "SCOPE_UNVERIFIED", message: "این اسکوپ در مجموعهٔ تأییدشده نیست." });
    return;
  }
  let saved;
  try {
    saved = await loadFinnotechSecrets();
  } catch (err) {
    const pub = publicFinnotechError(err);
    res.status(pub.status).json({ code: pub.code, message: pub.message });
    return;
  }
  if (!saved) {
    res.status(409).json({
      code: "NOT_CONFIGURED",
      message: "اعتبارنامه فین‌تک پیکربندی نشده است.",
    });
    return;
  }
  const result = await checkFinnotechCredential({ ...saved, scope });
  await writeAdminAudit({
    adminActorId: session.keycloakUserId,
    action: "admin.finnotech.credential-check",
    status: result.credentialCheck === "succeeded" ? "success" : "failure",
    targetResourceId: "finnotech:default",
    ipAddress: clientIp(req),
    detail: { scope, scopeEntitled: result.scopeEntitled, reason: result.reason ?? null },
  });
  let recorded = true;
  try {
    await recordFinnotechServiceCheck({
      scope,
      credentialVersion: saved.credentialVersion,
      environment: saved.environment,
      credentialCheck: result.credentialCheck,
      scopeEntitled: result.scopeEntitled,
      reason: result.reason ?? null,
      checkedBy: session.keycloakUserId,
    });
  } catch {
    recorded = false;
  }
  res.status(200).json({
    credentialCheck: result.credentialCheck,
    scopeEntitled: result.scopeEntitled,
    scopes: result.scopes,
    proves: result.proves,
    message:
      result.credentialCheck === "failed"
        ? finnotechCheckMessage(result.reason)
        : result.scopeEntitled === false
          ? finnotechCheckMessage("SCOPE_NOT_GRANTED")
          : null,
    recorded,
  });
}
