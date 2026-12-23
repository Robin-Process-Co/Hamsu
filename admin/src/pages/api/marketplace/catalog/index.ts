import type { NextApiRequest, NextApiResponse } from "next";
import { forwardMarketCommand, requireMarketCommand } from "../../../../lib/market-admin";

/** Whole product catalog for Admin. Refused until its permission key is approved. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const access = await requireMarketCommand(req, res, "catalog.read", "GET");
  if (!access) return;
  await forwardMarketCommand(req, res, access, "catalog.read", { method: "GET", path: "/catalog" });
}
