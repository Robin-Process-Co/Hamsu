import type { NextApiRequest, NextApiResponse } from "next";
import { changePassword } from "../../../../lib/admin-auth-service";
import { requireSession } from "../../../../lib/http";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return;
  }
  const session = await requireSession(req);
  if (!session) {
    res.status(401).json({ code: "UNAUTHORIZED", message: "Admin session required" });
    return;
  }
  if (session.state !== "setup_password") {
    res.status(403).json({
      code: "SETUP_STEP_DENIED",
      message: "Password change is not available for the current setup state",
    });
    return;
  }
  const currentPassword = String(req.body?.currentPassword || "");
  const newPassword = String(req.body?.newPassword || "");
  const result = await changePassword({ session, currentPassword, newPassword });
  if (!result.ok) {
    res.status(400).json(result);
    return;
  }
  res.status(200).json({ ok: true, next: "setup_totp" });
}
