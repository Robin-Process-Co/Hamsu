import type { NextApiRequest, NextApiResponse } from "next";
import { forwardMarketCommand, requireMarketCommand } from "../../../../lib/market-admin";
import { isMarketUuid } from "../../../../lib/market-admin-policy";

/** Catalog audit history, optionally for one entity. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const access = await requireMarketCommand(req, res, "catalog.read", "GET");
  if (!access) return;
  const params = new URLSearchParams({ limit: "100" });
  const type = req.query.entityType;
  if (typeof type === "string" && /^[a-z_]{1,40}$/.test(type)) params.set("entityType", type);
  const id = req.query.entityId;
  if (typeof id === "string" && (isMarketUuid(id) || /^[A-Za-z0-9/._%-]{1,40}$/.test(id))) params.set("entityId", id);
  await forwardMarketCommand(req, res, access, "catalog.read", { method: "GET", path: `/catalog/audit?${params}` });
}
