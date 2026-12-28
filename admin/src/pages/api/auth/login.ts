import type { NextApiRequest, NextApiResponse } from "next";
import {
  loginAdmin,
  loginChallengeCookieName,
  sessionCookieName,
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
import { resolveLoginChallengeId } from "../../../lib/login-challenge-id";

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
  const resolved = resolveLoginChallengeId({
    cookieValue: readCookie(req, loginChallengeCookieName()),
    bodyValue: req.body?.challengeId ?? req.body?.challenge_id,
  });
  const challengeId = resolved.challengeId;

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

  // An outage says nothing about the password; the caller must not read it as a refusal.
  const result = await loginAdmin({
    username: username || undefined,
    password: password || undefined,
    totp,
    challengeId,
    ipAddress: clientIp(req) || undefined,
  }).catch((err: unknown) => {
    console.error(JSON.stringify({ level: "error", service: "admin-panel", event: "admin_login_unavailable", reason: err instanceof Error ? (/^[A-Z0-9_]{3,60}$/.test(err.message) ? err.message : err.name) : "unknown" }));
    return null;
  });
  if (!result) {
    res.status(503).json({ ok: false, code: "IDP_UNAVAILABLE", message: "ورود در حال حاضر ممکن نیست، چون سامانهٔ هویت یا پایگاه دادهٔ پنل پاسخ نمی‌دهد. کمی بعد دوباره وارد شوید." });
    return;
  }

  if (!result.ok) {
    if (
      result.code === "CHALLENGE_REQUIRED" ||
      result.code === "CHALLENGE_EXPIRED" ||
      result.code === "CHALLENGE_CONSUMED"
    ) {
      clearLoginChallengeCookie(res);
    }
    if (result.retryAfterSeconds) res.setHeader("Retry-After", String(result.retryAfterSeconds));
    const status =
      result.code === "VALIDATION"
        ? 400
        : result.code === "LOGIN_THROTTLED"
        ? 429
        : result.code === "SINGLETON_VIOLATED" ||
            result.code === "IDP_SUPER_ADMIN_LIST_FAILED"
          ? 403
          : 401;
    res.status(status).json({
      ...result,
      // Non-secret diagnostics for operators / support (no ticket values).
      challenge_source: resolved.source,
    });
    return;
  }

  if (result.requireTotp) {
    // Avoid an unnecessary Max-Age=0 session clear when no session cookie exists;
    // some browsers mishandle multiple Set-Cookie headers on one response.
    if (readCookie(req, sessionCookieName())) {
      clearSessionCookie(res);
    }
    setLoginChallengeCookie(res, result.challengeId);
    res.status(200).json({
      ok: true,
      require_totp: true,
      username: result.username,
      // Continuity fallback if the HttpOnly cookie is dropped before TOTP POST.
      challenge_id: result.challengeId,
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
