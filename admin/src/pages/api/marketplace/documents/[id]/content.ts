import type { NextApiRequest, NextApiResponse } from "next";
import { forwardMarketContent, requireMarketCommand } from "../../../../../lib/market-admin";
import { isMarketUuid } from "../../../../../lib/market-admin-policy";

/** Download of one clean document for an authorized reviewer. Audited on every request. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const id = req.query.id;
  const target = typeof id === "string" ? id : undefined;
  const access = await requireMarketCommand(req, res, "document.review", "GET", target);
  if (!access) return;
  if (!isMarketUuid(id)) {
    res.status(400).json({ code: "VALIDATION", message: "Document id must be a UUID" });
    return;
  }
  await forwardMarketContent(req, res, access, "document.review", {
    path: `/documents/${id.toLowerCase()}/content`,
    target: id.toLowerCase(),
  });
}
