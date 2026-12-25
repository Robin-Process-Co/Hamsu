import type { NextApiRequest, NextApiResponse } from "next";
import { publishDrafts, requireConfigAccess } from "../../../lib/config-admin";
import { CONFIG_PUBLISH, publicationDraftIds } from "../../../lib/config-admin-policy";

/** Publishes approved drafts as one new immutable configuration version. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const access = await requireConfigAccess(req, res, CONFIG_PUBLISH, "POST", "publish");
  if (!access) return;
  const draftIds = publicationDraftIds((req.body as { draftIds?: unknown } | null)?.draftIds);
  if (!draftIds) {
    res.status(400).json({ code: "VALIDATION", message: "At least one draft is required" });
    return;
  }
  const result = await publishDrafts(req, access, draftIds);
  res.status(result.status).json(result.body);
}
