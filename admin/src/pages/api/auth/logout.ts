import type { NextApiRequest, NextApiResponse } from "next";
import { logoutSession } from "../../../lib/admin-auth-service";
import { clearSessionCookie, requireSession } from "../../../lib/http";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return;
  }
  const session = await requireSession(req);
  await logoutSession(session);
  clearSessionCookie(res);
  res.status(200).json({ ok: true });
}
