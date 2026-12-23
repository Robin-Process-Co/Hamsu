import type { NextApiRequest, NextApiResponse } from "next";
import { forwardMarketCommand, requireMarketCommand } from "../../../../../lib/market-admin";
import { isMarketUuid } from "../../../../../lib/market-admin-policy";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const id = req.query.id;
  const access = await requireMarketCommand(req, res, "competition.view", "GET", typeof id === "string" ? id : undefined);
  if (!access) return;
  if (!isMarketUuid(id)) {
    res.status(400).json({ code: "VALIDATION", message: "Competition id must be a UUID" });
    return;
  }
  await forwardMarketCommand(req, res, access, "competition.view", { method: "GET", path: `/competitions/${id.toLowerCase()}` });
}
