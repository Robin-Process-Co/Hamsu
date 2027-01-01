import type { NextApiRequest, NextApiResponse } from "next";
import { resolveAdminPermissions, sessionIsSuperAdminSingleton } from "../../../lib/admin-rbac";
import { requireSession } from "../../../lib/http";
import { MARKET_COMMANDS, marketPermissionKey, stageReviewKey } from "../../../lib/market-admin-policy";
import { stageReviewOpen } from "../../../lib/stage-review";

/**
 * What this operator can do in the marketplace section right now. Presentation only:
 * every command route checks again on its own.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return;
  }
  const session = await requireSession(req);
  if (!session || session.state !== "active") {
    res.status(401).json({ code: "UNAUTHORIZED", message: "Admin session required" });
    return;
  }
  let permissions: readonly string[];
  let stageReviewer = false;
  try {
    permissions = await resolveAdminPermissions(session);
    stageReviewer = stageReviewOpen() && (await sessionIsSuperAdminSingleton(session));
  } catch {
    res.status(503).json({ code: "PERMISSION_LOOKUP_FAILED", message: "Permission lookup failed" });
    return;
  }
  const commands: Record<string, { keyApproved: boolean; granted: boolean }> = {};
  for (const command of MARKET_COMMANDS) {
    if (stageReviewer && stageReviewKey(command)) {
      commands[command] = { keyApproved: true, granted: true };
      continue;
    }
    const key = marketPermissionKey(command);
    commands[command] = { keyApproved: key !== null, granted: key !== null && permissions.includes(key) };
  }
  res.status(200).json({ commands });
}
