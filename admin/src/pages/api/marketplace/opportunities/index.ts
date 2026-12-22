import type { NextApiRequest, NextApiResponse } from "next";
import { forwardMarketCommand, requireMarketCommand } from "../../../../lib/market-admin";
import { marketListQuery } from "../../../../lib/market-admin-policy";

/** Supervision list and approval queue. Refused until its permission key is approved. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const access = await requireMarketCommand(req, res, "opportunity.review", "GET");
  if (!access) return;
  await forwardMarketCommand(req, res, access, "opportunity.review", {
    method: "GET",
    path: `/opportunities${marketListQuery(req.query)}`,
  });
}
