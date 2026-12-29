import type { NextApiRequest, NextApiResponse } from "next";
import { reportLostRecord, writeAdminAudit } from "../../../../lib/admin-audit";
import { guardFinnotechRequest } from "../../../../lib/finnotech-api-guard";
import {
  FINNOTECH_VERIFIED_SCOPES,
  loadFinnotechSecrets,
  publicFinnotechError,
} from "../../../../lib/finnotech-settings";
import { finnotechCheckMessage, finnotechFailureMessage, recordFinnotechServiceCheck } from "../../../../lib/finnotech-readiness";
import { checkFinnotechCredential } from "../../../../lib/finnotech-token";

/** Token-endpoint check only. Does not call Shahkar, SMS, KYC, or KYB operations. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return;
  }
  // finnotech:manage, HTTPS and CSRF (FINNOTECH_MANAGE is enforced inside the guard).
  const actor = await guardFinnotechRequest(req, res, { mutation: true });
  if (!actor) return;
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
      message: "بررسی اتصال به شناسه برنامه، گذرواژه برنامه، کد ملی یا شناسهٔ ملی فراخواننده و محیط نیاز دارد.",
    });
    return;
  }
  const result = await checkFinnotechCredential({ ...saved, scope });
  await writeAdminAudit({
    adminActorId: actor.actorId,
    action: "admin.finnotech.credential-check",
    status: result.credentialCheck === "succeeded" ? "success" : "failure",
    targetResourceId: "finnotech:default",
    ipAddress: actor.ipAddress,
    detail: { scope, scopeEntitled: result.scopeEntitled, reason: result.reason ?? null },
  }).catch(reportLostRecord("admin.finnotech.credential-check"));
  let recorded = true;
  try {
    await recordFinnotechServiceCheck({
      scope,
      credentialVersion: saved.credentialVersion,
      environment: saved.environment,
      credentialCheck: result.credentialCheck,
      scopeEntitled: result.scopeEntitled,
      reason: result.reason ?? null,
      checkedBy: actor.actorId,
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
        ? finnotechFailureMessage(result)
        : result.scopeEntitled === false
          ? finnotechCheckMessage("SCOPE_NOT_GRANTED")
          : null,
    recorded,
  });
}
