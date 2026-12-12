import type { NextApiRequest, NextApiResponse } from "next";
import { verifyTotpEnrollment } from "../../../../../lib/admin-auth-service";
import { requireSession } from "../../../../../lib/http";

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
  if (session.state !== "setup_totp") {
    res.status(403).json({
      code: "SETUP_STEP_DENIED",
      message: "TOTP verification is not available for the current setup state",
    });
    return;
  }
  const code = String(req.body?.code || "").trim();
  const result = await verifyTotpEnrollment({ session, code });
  if (!result.ok) {
    res.status(400).json(result);
    return;
  }
  res.status(200).json({ ok: true, setupComplete: true });
}
