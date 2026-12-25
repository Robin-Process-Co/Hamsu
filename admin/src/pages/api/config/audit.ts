import type { NextApiRequest, NextApiResponse } from "next";
import { actorNames, configAuditHistory, requireConfigAccess } from "../../../lib/config-admin";
import { CONFIG_VIEW } from "../../../lib/config-admin-policy";

/** Audit history of the configuration workflow, newest first. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const access = await requireConfigAccess(req, res, CONFIG_VIEW, "GET", "audit.read");
  if (!access) return;
  const before = typeof req.query.before === "string" && !Number.isNaN(Date.parse(req.query.before)) ? new Date(req.query.before).toISOString() : null;
  const entries = await configAuditHistory(100, before);
  res.status(200).json({ entries, actors: await actorNames(entries.map((e) => e.actorId)) });
}
