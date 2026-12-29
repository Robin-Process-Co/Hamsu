import type { NextApiRequest, NextApiResponse } from "next";
import { forwardMarketCommand, requireMarketCommand } from "../../../../lib/market-admin";
import { marketListQuery } from "../../../../lib/market-admin-policy";

/** Active competitions without participant data. Needs `competition:monitor` (D-192). */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const access = await requireMarketCommand(req, res, "competition.view", "GET");
  if (!access) return;
  await forwardMarketCommand(req, res, access, "competition.view", {
    method: "GET",
    path: `/competitions${marketListQuery(req.query)}`,
  });
}
