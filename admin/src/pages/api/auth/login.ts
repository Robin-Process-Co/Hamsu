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
import { normalizeOtpDigits } from "../../../lib/otp-digits";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return;
  }
  await ensureAdminSchema();

  const username = String(req.body?.username || "").trim();
  const password = String(req.body?.password || "");
  const totpRaw =
    req.body?.totp === undefined || req.body?.totp === null
      ? ""
      : normalizeOtpDigits(String(req.body.totp));
  const totp = totpRaw.length > 0 ? totpRaw : undefined;
  const challengeId = readCookie(req, loginChallengeCookieName());

  // Empty TOTP submit with an active challenge must not return require_totp success
  // (that left the browser on the TOTP step with no error).
  if (challengeId && !totp && !username && !password) {
    res.status(400).json({
      ok: false,
      code: "VALIDATION",
      message: "کد تایید دو مرحله‌ای الزامی است.",
    });
    return;
  }

  const result = await loginAdmin({
    username: username || undefined,
    password: password || undefined,
    totp,
    challengeId,
    ipAddress: clientIp(req) || undefined,
  });

  if (!result.ok) {
    if (
      result.code === "CHALLENGE_REQUIRED" ||
      result.code === "CHALLENGE_EXPIRED" ||
      result.code === "CHALLENGE_CONSUMED"
    ) {
      clearLoginChallengeCookie(res);
    }
    const status =
      result.code === "VALIDATION"
        ? 400
        : result.code === "SINGLETON_VIOLATED" ||
            result.code === "IDP_SUPER_ADMIN_LIST_FAILED"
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
  const setupRequired =
    result.state === "setup_password" || result.state === "setup_totp";
  res.status(200).json({
    ok: true,
    require_totp: false,
    setup_required: setupRequired,
    step:
      result.state === "setup_password"
        ? "password"
        : result.state === "setup_totp"
          ? "totp"
          : null,
    state: result.state,
    username: result.username,
  });
}
