import type { NextApiRequest, NextApiResponse } from "next";
import { forwardMarketCommand, requireMarketCommand } from "../../../../lib/market-admin";

/** Reviews of results that nobody confirmed in time. Needs `result_confirmation:view` (D-323). No party and no amount. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const access = await requireMarketCommand(req, res, "result_confirmation.view", "GET");
  if (!access) return;
  await forwardMarketCommand(req, res, access, "result_confirmation.view", {
    method: "GET",
    path: `/result-confirmations${req.query.includeClosed === "true" ? "?includeClosed=true" : ""}`,
  });
}
