import type { NextApiRequest, NextApiResponse } from "next";
import { writeAdminAudit } from "../../../../lib/admin-audit";
import { guardFinnotechRequest } from "../../../../lib/finnotech-api-guard";
import { finnotechCheckMessage } from "../../../../lib/finnotech-readiness";
import { publicFinnotechError } from "../../../../lib/finnotech-settings";
import { refreshStoredFinnotechToken, validateStoredFinnotechToken } from "../../../../lib/finnotech-token";

const TOKEN_ERRORS = new Set([
  "FINNOTECH_REFRESH_UNAPPROVED",
  "FINNOTECH_REFRESH_UNAVAILABLE",
  "FINNOTECH_TOKEN_REJECTED",
  "FINNOTECH_TOKEN_NETWORK",
  "FINNOTECH_NETWORK_BLOCKED",
  "FINNOTECH_TOKEN_STALE",
]);

/**
 * Stored-token actions (TASK 11B): `validate` reads expiry and scopes from the stored token
 * without calling Finnotech; `refresh` renews it through the refresh contract once approved.
 * Responses and audit records never include token values.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return;
  }
  const actor = await guardFinnotechRequest(req, res, { mutation: true });
  if (!actor) return;
  const action = (req.body as { action?: unknown } | undefined)?.action;
  if (action !== "validate" && action !== "refresh") {
    res.status(400).json({ code: "ACTION_INVALID", message: "عملیات توکن معتبر نیست." });
    return;
  }
  try {
    if (action === "validate") {
      const result = await validateStoredFinnotechToken();
      await writeAdminAudit({
        adminActorId: actor.actorId,
        action: "admin.finnotech.token-validate",
        status: "success",
        targetResourceId: "finnotech:default",
        ipAddress: actor.ipAddress,
        detail: { present: result.present, expired: result.expired, source: result.source },
      }).catch(() => undefined);
      res.status(200).json(result);
      return;
    }
    const refreshed = await refreshStoredFinnotechToken();
    await writeAdminAudit({
      adminActorId: actor.actorId,
      action: "admin.finnotech.token-refresh",
      status: "success",
      targetResourceId: "finnotech:default",
      ipAddress: actor.ipAddress,
      detail: { expiresAt: refreshed.expiresAt },
    }).catch(() => undefined);
    res.status(200).json({ refreshed: true, expiresAt: refreshed.expiresAt, message: "توکن تمدید و در Vault ذخیره شد." });
  } catch (err) {
    const code = err instanceof Error ? err.message : "FINNOTECH_UPDATE_FAILED";
    await writeAdminAudit({
      adminActorId: actor.actorId,
      action: action === "refresh" ? "admin.finnotech.token-refresh" : "admin.finnotech.token-validate",
      status: "failure",
      targetResourceId: "finnotech:default",
      ipAddress: actor.ipAddress,
      detail: { reason: TOKEN_ERRORS.has(code) ? code : publicFinnotechError(err).code },
    }).catch(() => undefined);
    if (TOKEN_ERRORS.has(code)) {
      res.status(code === "FINNOTECH_TOKEN_STALE" ? 409 : 422).json({ code, message: finnotechCheckMessage(code) });
      return;
    }
    const pub = publicFinnotechError(err);
    res.status(pub.status).json({ code: pub.code, message: pub.message });
  }
}
