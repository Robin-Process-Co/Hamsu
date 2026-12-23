import type { NextApiRequest, NextApiResponse } from "next";
import { forwardMarketCommand, requireMarketCommand } from "../../../../../../lib/market-admin";
import { isMarketUuid, marketObject } from "../../../../../../lib/market-admin-policy";

/** Save the category's draft specification template. The published version is never edited. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const id = req.query.id;
  const target = typeof id === "string" ? id : undefined;
  const access = await requireMarketCommand(req, res, "catalog.manage", "POST", target);
  if (!access) return;
  const body = marketObject(req.body);
  if (!isMarketUuid(id) || !body) {
    res.status(400).json({ code: "VALIDATION", message: "A category id and a JSON object are required" });
    return;
  }
  await forwardMarketCommand(req, res, access, "catalog.manage", {
    method: "PUT",
    path: `/catalog/categories/${id.toLowerCase()}/template`,
    body,
    target: id.toLowerCase(),
  });
}
