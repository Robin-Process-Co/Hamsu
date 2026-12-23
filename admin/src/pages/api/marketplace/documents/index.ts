import type { NextApiRequest, NextApiResponse } from "next";
import { forwardMarketCommand, requireMarketCommand } from "../../../../lib/market-admin";
import { isMarketUuid } from "../../../../lib/market-admin-policy";

/** Documents of one opportunity with their scan and review status. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const access = await requireMarketCommand(req, res, "document.review", "GET");
  if (!access) return;
  const id = req.query.opportunityId;
  if (!isMarketUuid(id)) {
    res.status(400).json({ code: "VALIDATION", message: "Opportunity id must be a UUID" });
    return;
  }
  await forwardMarketCommand(req, res, access, "document.review", {
    method: "GET",
    path: `/documents?opportunityId=${id.toLowerCase()}`,
  });
}
