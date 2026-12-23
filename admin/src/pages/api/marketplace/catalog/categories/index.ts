import type { NextApiRequest, NextApiResponse } from "next";
import { forwardMarketCommand, requireMarketCommand } from "../../../../../lib/market-admin";
import { marketObject } from "../../../../../lib/market-admin-policy";

/** Create a category. The operator comes from the Admin session. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const access = await requireMarketCommand(req, res, "catalog.manage", "POST");
  if (!access) return;
  const body = marketObject(req.body);
  if (!body) {
    res.status(400).json({ code: "VALIDATION", message: "A JSON object is required" });
    return;
  }
  await forwardMarketCommand(req, res, access, "catalog.manage", { method: "POST", path: "/catalog/categories", body });
}
