import type { NextApiRequest, NextApiResponse } from "next";
import { resolveAdminPermissions } from "../../../lib/admin-rbac";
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
  const permissions =
    session.state === "active" ? await resolveAdminPermissions(session) : [];
  res.status(200).json({
    username: session.username,
    state: session.state,
    setupComplete: session.state === "active",
    permissions,
  });
}
