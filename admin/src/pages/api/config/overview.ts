import type { NextApiRequest, NextApiResponse } from "next";
import { actorNames, heldConfigPermissions, listDrafts, readFromService, requireConfigAccess } from "../../../lib/config-admin";
import { CONFIG_VIEW } from "../../../lib/config-admin-policy";

/** Settings registry, published values, open drafts and consumer synchronization, in one read. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const access = await requireConfigAccess(req, res, CONFIG_VIEW, "GET", "overview");
  if (!access) return;
  const [registry, current, consumers] = await Promise.all([
    readFromService(access, "/registry"),
    readFromService(access, "/current"),
    readFromService(access, "/consumers"),
  ]);
  const failed = [registry, current, consumers].find((r) => r.status !== 200);
  if (failed) {
    res.status(failed.status === 503 ? 503 : 502).json({ code: failed.body.code ?? "CONFIG_SERVICE_ANSWER_INVALID", message: "The configuration service is unavailable." });
    return;
  }
  const drafts = await listDrafts("open", access);
  const ids = new Set<string>([access.session.keycloakUserId]);
  for (const d of drafts) {
    d.authorIds.forEach((id) => ids.add(id));
    if (d.decision) ids.add(d.decision.approverId);
  }
  if (typeof current.body.publishedBy === "string") ids.add(current.body.publishedBy);
  res.status(200).json({
    settings: registry.body.settings,
    current: current.body,
    consumers: consumers.body.consumers,
    drafts,
    actors: await actorNames(ids),
    me: { id: access.session.keycloakUserId, permissions: await heldConfigPermissions(access.session), superAdmin: access.superAdmin },
  });
}
