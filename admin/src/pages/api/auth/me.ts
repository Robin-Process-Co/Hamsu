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
  try {
    const permissions = active ? await resolveAdminPermissions(session) : [];
    const isSuperAdmin = active ? await sessionIsSuperAdminSingleton(session) : false;
    res.status(200).json({
      username: session.username,
      state: session.state,
      setupComplete: active,
      permissions,
      isSuperAdmin,
    });
  } catch {
    res.status(503).json({
      code: "PERMISSION_LOOKUP_FAILED",
      message: "Permission lookup failed",
    });
  }
}
