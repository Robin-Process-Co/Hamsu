import type { NextApiRequest, NextApiResponse } from "next";
import {
  resolveAdminPermissions,
  sessionIsSuperAdminSingleton,
} from "../../../lib/admin-rbac";
import { requireSession } from "../../../lib/http";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return;
  }
  const session = await requireSession(req);
  if (!session) {
    res.status(401).json({ code: "UNAUTHORIZED", message: "Admin session required" });
    return;
  }
  const active = session.state === "active";
  let permissions: string[] = [];
  if (active) {
    try {
      permissions = await resolveAdminPermissions(session);
    } catch {
      // The session row loaded. A failed permission query is not a missing sign-in:
      // middleware uses this response only to learn session state. Final decide
      // repeats the query and reports unavailability without sending a command.
      permissions = [];
    }
  }
  const isSuperAdmin = active ? await sessionIsSuperAdminSingleton(session) : false;
  res.status(200).json({
    username: session.username,
    state: session.state,
    setupComplete: active,
    permissions,
    isSuperAdmin,
  });
}
