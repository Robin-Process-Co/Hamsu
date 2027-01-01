import type { NextApiRequest, NextApiResponse } from "next";
import { actorNames, createDraft, listDrafts, requireConfigAccess } from "../../../../lib/config-admin";
import { CONFIG_MANAGE, CONFIG_VIEW, configText, configValueShape, isSettingKey } from "../../../../lib/config-admin-policy";

/** GET: finished drafts (published, withdrawn, superseded). POST: a new draft for one setting. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method === "POST") {
    const access = await requireConfigAccess(req, res, CONFIG_MANAGE, "POST", "draft.create");
    if (!access) return;
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    if (!isSettingKey(body.settingKey) || !configValueShape(body.value)) {
      res.status(400).json({ code: "VALIDATION", message: "A setting and a value are required" });
      return;
    }
    const result = await createDraft(req, access, { settingKey: body.settingKey, value: body.value, note: configText(body.note) });
    res.status(result.status).json(result.body);
    return;
  }
  const access = await requireConfigAccess(req, res, CONFIG_VIEW, "GET", "draft.list");
  if (!access) return;
  const drafts = await listDrafts("closed", access);
  const ids = new Set<string>();
  for (const d of drafts) {
    d.authorIds.forEach((id) => ids.add(id));
    if (d.decision) ids.add(d.decision.approverId);
  }
  res.status(200).json({ drafts, actors: await actorNames(ids) });
}
