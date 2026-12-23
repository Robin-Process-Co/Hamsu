import type { NextApiRequest, NextApiResponse } from "next";
import { forwardMarketCommand, requireMarketCommand } from "../../../../../../lib/market-admin";
import { isMarketUuid, marketObject } from "../../../../../../lib/market-admin-policy";

/** Read a category with its products and template versions (GET), or edit it (POST). */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const id = req.query.id;
  const target = typeof id === "string" ? id : undefined;
  const write = req.method === "POST";
  const command = write ? "catalog.manage" : "catalog.read";
  const access = await requireMarketCommand(req, res, command, write ? "POST" : "GET", target);
  if (!access) return;
  if (!isMarketUuid(id)) {
    res.status(400).json({ code: "VALIDATION", message: "Category id must be a UUID" });
    return;
  }
  const path = `/catalog/categories/${id.toLowerCase()}`;
  if (!write) {
    await forwardMarketCommand(req, res, access, command, { method: "GET", path });
    return;
  }
  const body = marketObject(req.body);
  if (!body) {
    res.status(400).json({ code: "VALIDATION", message: "A JSON object is required" });
    return;
  }
  await forwardMarketCommand(req, res, access, command, { method: "PATCH", path, body, target: id.toLowerCase() });
}
