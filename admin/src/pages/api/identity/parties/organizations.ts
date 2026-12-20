import type { NextApiRequest, NextApiResponse } from "next";
import { IDENTITY_ORGANIZATIONS_VIEW } from "../../../../lib/admin-rbac";
import { clientIp } from "../../../../lib/http";
import { listOrganizations } from "../../../../lib/parties-directory";
import {
  requirePartiesAccess,
  sendPartiesError,
  writePartiesAccessAudit,
} from "../../../../lib/parties-http";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const access = await requirePartiesAccess(req, res, IDENTITY_ORGANIZATIONS_VIEW, {
    action: "admin.parties.organizations.list",
    partyType: "organization",
  });
  if (!access) return;
  try {
    const page = await listOrganizations(req.query as Record<string, unknown>);
    await writePartiesAccessAudit({
      actorId: access.actorId,
      action: "admin.parties.organizations.list",
      permission: IDENTITY_ORGANIZATIONS_VIEW,
      partyType: "organization",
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
