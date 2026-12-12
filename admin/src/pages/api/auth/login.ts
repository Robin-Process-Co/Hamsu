import type { NextApiRequest, NextApiResponse } from "next";
import {
  loginAdmin,
  loginChallengeCookieName,
} from "../../../lib/admin-auth-service";
import {
  clearLoginChallengeCookie,
  clearSessionCookie,
  clientIp,
  readCookie,
  setLoginChallengeCookie,
  setSessionCookie,
} from "../../../lib/http";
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
  const challengeId = readCookie(req, loginChallengeCookieName());

  const result = await loginAdmin({
    username: username || undefined,
    password: password || undefined,
    totp,
    challengeId,
    ipAddress: clientIp(req) || undefined,
  });

  if (!result.ok) {
    const status =
      result.code === "VALIDATION"
        ? 400
        : result.code === "SINGLETON_VIOLATED"
          ? 403
          : 401;
    res.status(status).json(result);
    return;
  }

  if (result.requireTotp) {
    clearSessionCookie(res);
    setLoginChallengeCookie(res, result.challengeId);
    res.status(200).json({
      ok: true,
      require_totp: true,
      username: result.username,
    });
    return;
  }

  clearLoginChallengeCookie(res);
  setSessionCookie(res, result.sessionId);
  res.status(200).json({
    ok: true,
    require_totp: false,
    state: result.state,
    username: result.username,
  });
}
