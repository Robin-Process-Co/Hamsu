import type { NextApiRequest, NextApiResponse } from "next";
import { startTotpEnrollment } from "../../../../../lib/admin-auth-service";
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
      message: "TOTP enrollment is not available for the current setup state",
    });
    return;
  }
  try {
    const started = await startTotpEnrollment(session);
    // Displaying secret alone does not complete enrollment (SA-AC-04).
    res.status(200).json({
      secret: started.secret,
      otpauthUrl: started.otpauthUrl,
      enrollmentComplete: false,
    });
  } catch (err) {
    res.status(400).json({
      code: (err as { code?: string }).code || "TOTP_START_FAILED",
      message: err instanceof Error ? err.message : "Unable to start TOTP enrollment",
    });
  }
}
