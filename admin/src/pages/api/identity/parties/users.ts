import type { NextApiRequest, NextApiResponse } from "next";
import { IDENTITY_USERS_VIEW } from "../../../../lib/admin-rbac";
import { clientIp } from "../../../../lib/http";
import { listUsers } from "../../../../lib/parties-directory";
import {
  requirePartiesAccess,
  sendPartiesError,
  writePartiesAccessAudit,
} from "../../../../lib/parties-http";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const access = await requirePartiesAccess(req, res, IDENTITY_USERS_VIEW, {
    action: "admin.parties.users.list",
    partyType: "user_account",
  });
  if (!access) return;
  try {
    const page = await listUsers(req.query as Record<string, unknown>);
    await writePartiesAccessAudit({
      actorId: access.actorId,
      action: "admin.parties.users.list",
      permission: IDENTITY_USERS_VIEW,
      partyType: "user_account",
      ipAddress: clientIp(req),
      filterNames: page.filterNames,
      resultCount: page.items.length,
    });
    res.status(200).json({
      items: page.items,
      total: page.total,
      limit: page.limit,
      offset: page.offset,
    });
  } catch (err) {
    sendPartiesError(res, err);
  }
}
