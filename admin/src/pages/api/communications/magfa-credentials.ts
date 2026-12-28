import type { NextApiRequest, NextApiResponse } from "next";
import { reportLostRecord, writeAdminAudit } from "../../../lib/admin-audit";
import { requireExplicitPermission } from "../../../lib/admin-permission-gate";
import { sessionIsSuperAdminSingleton } from "../../../lib/admin-rbac";
import { adminMutationOriginAllowed, clientIp, requireSession } from "../../../lib/http";
import { refuseUnconfirmedOperator } from "../../../lib/operator-refusal";
import { writeVaultSecret } from "../../../lib/vault-smtp";

const FIELD = /^[^\s\u0000-\u001f]{1,128}$/;

/** Write-only Magfa credentials into Vault. Nothing is read back, echoed, logged or audited by value. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") return res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
  const session = await requireSession(req);
  if (!session) return res.status(401).json({ code: "UNAUTHORIZED", message: "Admin session required" });
  if (session.state !== "active") return res.status(403).json({ code: "SETUP_INCOMPLETE", message: "Complete Admin setup first" });
  if (!adminMutationOriginAllowed(req)) return res.status(403).json({ code: "FORBIDDEN", message: "Cross-origin request rejected" });
  const gate = await requireExplicitPermission(session, "communications:channels_manage");
  if (!gate.ok) return res.status(gate.status).json({ code: gate.code, message: gate.message });
  // Replacing provider credentials is the Super Admin's alone; the channel key does not reach it.
  if (!(await sessionIsSuperAdminSingleton(session).catch(() => false))) {
    return res.status(403).json({ code: "FORBIDDEN", message: "Super Admin only" });
  }
  if (await refuseUnconfirmedOperator(session, res)) return;

  const { domain, username, password } = (req.body || {}) as Record<string, unknown>;
  const values = [domain, username, password];
  if (!values.every((v) => typeof v === "string" && FIELD.test(v))) {
    return res.status(400).json({ code: "VALIDATION_FAILED", message: "domain, username and password are required" });
  }
  const path = process.env.VAULT_MAGFA_SECRET_PATH?.trim() || "secret/data/dev/main/magfa";
  const result = await writeVaultSecret(path, { domain, username, password }, "magfa");
  const unconfirmed = result.ok === false && result.reason.endsWith("UNCONFIRMED");
  await writeAdminAudit({
    adminActorId: session.keycloakUserId,
    action: "admin.magfa.update",
    status: result.ok ? "success" : unconfirmed ? "incomplete" : "failure",
    targetResourceId: "magfa:default",
    ipAddress: clientIp(req),
    detail: null,
  }).catch(reportLostRecord("admin.magfa.update"));
  if (result.ok === false) {
    return res.status(unconfirmed ? 504 : 503).json({ code: unconfirmed ? "SAVE_UNCONFIRMED" : "SAVE_FAILED" });
  }
  return res.status(200).json({ ok: true });
}
