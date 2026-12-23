import type { NextApiRequest, NextApiResponse } from "next";
import { forwardMarketCommand, requireMarketCommand } from "../../../../../lib/market-admin";
import { isMarketUuid, marketObject } from "../../../../../lib/market-admin-policy";

/** Edit, activate or deactivate a product. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const id = req.query.id;
  const target = typeof id === "string" ? id : undefined;
  const access = await requireMarketCommand(req, res, "catalog.manage", "POST", target);
  if (!access) return;
  const body = marketObject(req.body);
  if (!isMarketUuid(id) || !body) {
    res.status(400).json({ code: "VALIDATION", message: "A product id and a JSON object are required" });
    return;
  }
  await forwardMarketCommand(req, res, access, "catalog.manage", {
    method: "PATCH",
    path: `/catalog/products/${id.toLowerCase()}`,
    body,
    target: id.toLowerCase(),
  });
}
