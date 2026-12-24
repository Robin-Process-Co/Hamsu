import type { NextApiRequest, NextApiResponse } from "next";
import { writeAdminAudit } from "../../../../lib/admin-audit";
import { guardFinnotechRequest } from "../../../../lib/finnotech-api-guard";
import { withFinnotechReadiness } from "../../../../lib/finnotech-readiness";
import { publicFinnotechError, rollbackFinnotechSettings } from "../../../../lib/finnotech-settings";
import { clearFinnotechTokenCache } from "../../../../lib/finnotech-token";

/** Restores an earlier Vault version as a new version (check-and-set, audited). */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return;
  }
  const actor = await guardFinnotechRequest(req, res, { mutation: true });
  if (!actor) return;
  const body = (req.body || {}) as Record<string, unknown>;
  try {
    const restored = await rollbackFinnotechSettings({
      actorId: actor.actorId,
      ipAddress: actor.ipAddress,
      version: Number(body.version),
      expectedVersion: Number(body.configVersion),
    });
    clearFinnotechTokenCache();
    // The change is stored; a failed read afterwards must not deny it.
    const view = await withFinnotechReadiness(restored).catch(() => {
      throw new Error("VAULT_WRITE_UNCONFIRMED");
    });
    res.status(200).json(view);
  } catch (err) {
    const pub = publicFinnotechError(err);
    await writeAdminAudit({
      adminActorId: actor.actorId,
      action: "admin.finnotech.rollback",
      status: pub.code === "VAULT_WRITE_UNCONFIRMED" || pub.code === "FINNOTECH_UPDATE_FAILED" ? "incomplete" : "failure",
      targetResourceId: "finnotech:default",
      ipAddress: actor.ipAddress,
      detail: { reason: pub.code },
    }).catch(() => undefined);
    res.status(pub.status).json({ code: pub.code, message: pub.message });
  }
}
