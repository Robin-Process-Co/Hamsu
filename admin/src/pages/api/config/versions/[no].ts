import type { NextApiRequest, NextApiResponse } from "next";
import { actorNames, readFromService, requireConfigAccess } from "../../../../lib/config-admin";
import { CONFIG_VIEW } from "../../../../lib/config-admin-policy";

/** One published version: its values, what it changed, and who wrote and approved each change. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const access = await requireConfigAccess(req, res, CONFIG_VIEW, "GET", "version.read");
  if (!access) return;
  const no = req.query.no;
  if (typeof no !== "string" || !/^[1-9]\d{0,11}$/.test(no)) {
    res.status(404).json({ code: "NOT_FOUND" });
    return;
  }
  const result = await readFromService(access, `/versions/${no}`);
  if (result.status !== 200) {
    res.status(result.status).json(result.body);
    return;
  }
  const evidence = (result.body.approvalEvidence as Array<{ authorId?: string; approverId?: string; contributorIds?: string[]; history?: Array<{ actorId?: string }> }>) ?? [];
  const ids = [
    String(result.body.publishedBy ?? ""),
    ...evidence.flatMap((e) => [e.authorId ?? "", e.approverId ?? "", ...(e.contributorIds ?? []), ...(e.history ?? []).map((h) => h.actorId ?? "")]),
  ];
  res.status(200).json({ version: result.body, actors: await actorNames(ids) });
}
