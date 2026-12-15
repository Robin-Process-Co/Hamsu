import type { NextApiRequest, NextApiResponse } from "next";
import {
  cancelLoginChallenge,
  loginChallengeCookieName,
} from "../../../lib/admin-auth-service";
import {
  clearLoginChallengeCookie,
  readCookie,
  setLoginChallengeCookie,
} from "../../../lib/http";
import { ensureAdminSchema } from "../../../lib/admin-db";
import { resolveLoginChallengeId } from "../../../lib/login-challenge-id";

/**
 * Cancel or inspect the short-lived login TOTP challenge (step-up ticket).
 * Accepts the HttpOnly cookie and, when the cookie was dropped, the continuity
 * header populated from the password-step JSON `challenge_id`.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  await ensureAdminSchema();
  const headerRaw = req.headers["x-hamsu-login-challenge"];
  const headerValue = Array.isArray(headerRaw) ? headerRaw[0] : headerRaw;
  const resolved = resolveLoginChallengeId({
    cookieValue: readCookie(req, loginChallengeCookieName()),
    bodyValue: headerValue,
  });
  const challengeId = resolved.challengeId;

  if (req.method === "GET") {
    if (!challengeId) {
      res.status(200).json({ active: false, challenge_source: "none" });
      return;
    }
    const { loginAdmin } = await import("../../../lib/admin-auth-service");
    const result = await loginAdmin({ challengeId });
    if (result.ok && result.requireTotp) {
      // Re-issue Set-Cookie so a dropped cookie can be restored for later TOTP POST.
      setLoginChallengeCookie(res, result.challengeId);
      res.status(200).json({
        active: true,
        username: result.username,
        challenge_source: resolved.source,
        // Same continuity channel as POST /api/auth/login require_totp.
        challenge_id: result.challengeId,
      });
      return;
    }
    clearLoginChallengeCookie(res);
    res.status(200).json({
      active: false,
      challenge_source: resolved.source,
    });
    return;
  }

  if (req.method === "DELETE") {
    await cancelLoginChallenge(challengeId);
    clearLoginChallengeCookie(res);
    res.status(200).json({ ok: true });
    return;
  }

  res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
}
