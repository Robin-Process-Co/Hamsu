import type { NextApiRequest, NextApiResponse } from "next";
import { loginAdmin } from "../../../lib/admin-auth-service";
import { clientIp, setSessionCookie } from "../../../lib/http";
import { ensureAdminSchema } from "../../../lib/admin-db";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return;
  }
  await ensureAdminSchema();
  const username = String(req.body?.username || "").trim();
  const password = String(req.body?.password || "");
  const totp = req.body?.totp ? String(req.body.totp).trim() : undefined;
  if (!username || !password) {
    res.status(400).json({ code: "VALIDATION", message: "Username and password are required" });
    return;
  }
  const result = await loginAdmin({
    username,
    password,
    totp,
    ipAddress: clientIp(req) || undefined,
  });
  if (!result.ok) {
    const status =
      result.code === "TOTP_REQUIRED"
        ? 401
        : result.code === "SINGLETON_VIOLATED"
          ? 403
          : 401;
    res.status(status).json(result);
    return;
  }
  setSessionCookie(res, result.sessionId);
  res.status(200).json({
    ok: true,
    state: result.state,
    username: result.username,
  });
}
