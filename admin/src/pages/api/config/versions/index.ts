import type { NextApiRequest, NextApiResponse } from "next";
import { actorNames, readFromService, requireConfigAccess } from "../../../../lib/config-admin";
import { CONFIG_VIEW } from "../../../../lib/config-admin-policy";

/** Published configuration versions, newest first. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const access = await requireConfigAccess(req, res, CONFIG_VIEW, "GET", "version.list");
  if (!access) return;
  const before = typeof req.query.before === "string" && /^\d{1,12}$/.test(req.query.before) ? `&before=${req.query.before}` : "";
  const result = await readFromService(access, `/versions?limit=50${before}`);
  if (result.status !== 200) {
    res.status(result.status).json(result.body);
    return;
  }
  const items = (result.body.items as Array<{ publishedBy?: string }>) ?? [];
  res.status(200).json({ items, actors: await actorNames(items.map((i) => i.publishedBy ?? "")) });
}
