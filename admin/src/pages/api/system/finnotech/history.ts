import type { NextApiRequest, NextApiResponse } from "next";
import { query } from "../../../../lib/admin-db";
import { sessionHasPermission } from "../../../../lib/admin-rbac";
import { guardFinnotechRequest } from "../../../../lib/finnotech-api-guard";
import { listFinnotechHistory, publicFinnotechError } from "../../../../lib/finnotech-settings";

/** Audit rows hold no credentials: writeAdminAudit drops secret- and token-named fields. */
type AuditRow = { timestamp: Date; admin_actor_id: string; action: string; status: string; detail: unknown };

/**
 * Configuration history (TASK 11B): Vault versions with non-secret summaries for every
 * `finnotech:manage` holder; audit entries only for holders of `audit:view` as well (D-071).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return;
  }
  const actor = await guardFinnotechRequest(req, res, { mutation: false });
  if (!actor || !actor.session) return;
  let versions;
  try {
    versions = await listFinnotechHistory();
  } catch (err) {
    const pub = publicFinnotechError(err);
    res.status(pub.status).json({ code: pub.code, message: pub.message });
    return;
  }
  let audit: Array<{ at: string; actorId: string; action: string; status: string; reason: string | null }> | null = null;
  let auditMessage: string | null = null;
  const canViewAudit = await sessionHasPermission(actor.session, "audit:view").catch(() => false);
  if (!canViewAudit) {
    auditMessage = "برای دیدن رخدادهای ممیزی، مجوز مشاهدهٔ ممیزی لازم است.";
  } else {
    try {
      const rows = await query<AuditRow>(
        `SELECT timestamp, admin_actor_id, action, status, detail
         FROM admin_panel_audit
         WHERE target_resource_id = 'finnotech:default'
         ORDER BY timestamp DESC
         LIMIT 50`,
      );
      audit = rows.rows.map((row) => {
        const detail = (row.detail && typeof row.detail === "object" ? row.detail : {}) as Record<string, unknown>;
        return {
          at: new Date(row.timestamp).toISOString(),
          actorId: row.admin_actor_id,
          action: row.action,
          status: row.status,
          reason: typeof detail.reason === "string" ? detail.reason : null,
        };
      });
    } catch {
      auditMessage = "خواندن رخدادهای ممیزی ممکن نشد.";
    }
  }
  res.status(200).json({ versions, audit, auditMessage });
}
