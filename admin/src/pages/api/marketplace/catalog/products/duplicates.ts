import type { NextApiRequest, NextApiResponse } from "next";
import { forwardMarketCommand, requireMarketCommand } from "../../../../../lib/market-admin";

/** Products that exist more than once (D-234), for investigation. Nothing is changed. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const access = await requireMarketCommand(req, res, "catalog.read", "GET");
  if (!access) return;
  await forwardMarketCommand(req, res, access, "catalog.read", { method: "GET", path: "/catalog/products/duplicates" });
}
