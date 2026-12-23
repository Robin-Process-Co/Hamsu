import type { NextApiRequest, NextApiResponse } from "next";
import { forwardMarketCommand, requireMarketCommand } from "../../../../../lib/market-admin";
import { marketCatalogList, marketObject } from "../../../../../lib/market-admin-policy";

/** Add an entry to a reference list (`create: true`) or relabel, activate or deactivate one. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const access = await requireMarketCommand(req, res, "catalog.manage", "POST");
  if (!access) return;
  const list = marketCatalogList(req.query.list);
  const body = marketObject(req.body);
  if (!list || !body) {
    res.status(400).json({ code: "VALIDATION", message: "A known list and a JSON object are required" });
    return;
  }
  const { create, ...entry } = body;
  await forwardMarketCommand(req, res, access, "catalog.manage", {
    method: create === true ? "POST" : "PATCH",
    path: `/catalog/lists/${list}`,
    body: entry,
    target: typeof entry.code === "string" ? `${list}:${entry.code}`.slice(0, 120) : list,
  });
}
