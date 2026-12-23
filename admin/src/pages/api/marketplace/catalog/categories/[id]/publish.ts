import type { NextApiRequest, NextApiResponse } from "next";
import { forwardMarketCommand, requireMarketCommand } from "../../../../../../lib/market-admin";
import { isMarketUuid, marketObject } from "../../../../../../lib/market-admin-policy";

/** Publish the category's draft template. Submitted and published opportunities keep their bound version. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const id = req.query.id;
  const target = typeof id === "string" ? id : undefined;
  const access = await requireMarketCommand(req, res, "catalog.publish_template", "POST", target);
  if (!access) return;
  const body = marketObject(req.body);
  if (!isMarketUuid(id) || !body) {
    res.status(400).json({ code: "VALIDATION", message: "A category id and a JSON object are required" });
    return;
  }
  await forwardMarketCommand(req, res, access, "catalog.publish_template", {
    method: "POST",
    path: `/catalog/categories/${id.toLowerCase()}/template/publish`,
    body,
    target: id.toLowerCase(),
  });
}
