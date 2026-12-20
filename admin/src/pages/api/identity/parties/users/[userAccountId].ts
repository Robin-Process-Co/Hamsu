import type { NextApiRequest, NextApiResponse } from "next";
import { query } from "../../../../../lib/admin-db";
import { IDENTITY_USERS_VIEW } from "../../../../../lib/admin-rbac";
import { clientIp } from "../../../../../lib/http";
import { getUserDetail } from "../../../../../lib/parties-directory";
import { firstQueryValue } from "../../../../../lib/parties-query";
import {
  requirePartiesAccess,
  sendPartiesError,
  writePartiesAccessAudit,
} from "../../../../../lib/parties-http";

async function loadAuditHistory(targetId: string) {
  const { rows } = await query<{
    timestamp: Date;
    action: string;
    status: string;
  }>(
    `SELECT timestamp, action, status
     FROM admin_panel_audit
     WHERE target_resource_id = $1
     ORDER BY timestamp DESC
     LIMIT 50`,
    [targetId],
  );
  return rows.map((row) => ({
    timestamp: new Date(row.timestamp).toISOString(),
    action: row.action,
    status: row.status,
  }));
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const userAccountId = firstQueryValue(req.query.userAccountId);
  const access = await requirePartiesAccess(req, res, IDENTITY_USERS_VIEW, {
    action: "admin.parties.users.detail",
    partyType: "user_account",
    targetResourceId: userAccountId,
  });
  if (!access) return;
  try {
    const includeAuditHistory = access.permissions.includes("audit:view");
    const detail = await getUserDetail(userAccountId, { includeAuditHistory });
    if (!detail) {
      res.status(404).json({ code: "NOT_FOUND", message: "User account not found" });
      return;
    }
    if (includeAuditHistory) {
      detail.auditHistory = {
        available: true,
        items: await loadAuditHistory(userAccountId),
      };
    }
    await writePartiesAccessAudit({
      actorId: access.actorId,
      action: "admin.parties.users.detail",
      permission: IDENTITY_USERS_VIEW,
      partyType: "user_account",
      targetResourceId: userAccountId,
      ipAddress: clientIp(req),
      resultCount: 1,
    });
    res.status(200).json(detail);
  } catch (err) {
    sendPartiesError(res, err);
  }
}
