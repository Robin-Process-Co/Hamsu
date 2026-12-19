import type { NextApiRequest, NextApiResponse } from "next";
import {
  loginChallengeCookieName,
  loadSession,
  sessionCookieName,
  type AdminSession,
} from "./admin-auth-service";

export function readCookie(req: NextApiRequest, name: string): string | undefined {
  const raw = req.headers.cookie || "";
  const parts = raw.split(/;\s*/);
  for (const p of parts) {
    const i = p.indexOf("=");
    if (i === -1) continue;
    if (p.slice(0, i) === name) return decodeURIComponent(p.slice(i + 1));
  }
  return undefined;
}

/**
 * Cookie Secure attribute policy.
 * Non-development environments fail closed: Secure is mandatory and cannot be
 * disabled by ADMIN_COOKIE_SECURE=false.
 * Development may omit Secure for HTTP local/VPS access unless forced.
 */
export function cookieSecureAttr(
  envName: string | undefined = process.env.HAMSU_APP_ENV,
  secureOverride: string | undefined = process.env.ADMIN_COOKIE_SECURE,
  origin: string = process.env.ADMIN_PANEL_ORIGIN || "",
): string {
  const env = (envName || "development").toLowerCase();
  if (env !== "development") {
    return "; Secure";
  }
  if (secureOverride === "true") return "; Secure";
  if (secureOverride === "false") return "";
  return origin.toLowerCase().startsWith("https://") ? "; Secure" : "";
}

function appendSetCookie(res: NextApiResponse, value: string): void {
  const prev = res.getHeader("Set-Cookie");
  if (!prev) {
    res.setHeader("Set-Cookie", value);
    return;
  }
  if (Array.isArray(prev)) {
    res.setHeader("Set-Cookie", [...prev.map(String), value]);
    return;
  }
  res.setHeader("Set-Cookie", [String(prev), value]);
}

export function setSessionCookie(res: NextApiResponse, sessionId: string): void {
  const secure = cookieSecureAttr();
  appendSetCookie(
    res,
    `${sessionCookieName()}=${encodeURIComponent(sessionId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${12 * 60 * 60}${secure}`,
  );
}

export function clearSessionCookie(res: NextApiResponse): void {
  const secure = cookieSecureAttr();
  appendSetCookie(
    res,
    `${sessionCookieName()}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`,
  );
}

/** Short-lived login step-up ticket (password verified / TOTP pending). */
export function setLoginChallengeCookie(
  res: NextApiResponse,
  challengeId: string,
): void {
  const secure = cookieSecureAttr();
  appendSetCookie(
    res,
    `${loginChallengeCookieName()}=${encodeURIComponent(challengeId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${5 * 60}${secure}`,
  );
}

export function clearLoginChallengeCookie(res: NextApiResponse): void {
  const secure = cookieSecureAttr();
  appendSetCookie(
    res,
    `${loginChallengeCookieName()}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`,
  );
}

function headerValue(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] || "";
  return value || "";
}

/**
 * Cookie-authenticated Admin mutations require same-origin evidence.
 * SameSite=Lax alone is not treated as CSRF proof.
 */
export function adminMutationOriginAllowed(
  req: NextApiRequest,
  allowedOrigin: string = process.env.ADMIN_PANEL_ORIGIN || "",
): boolean {
  const expected = allowedOrigin.trim().replace(/\/$/, "");
  if (!expected) return false;
  const origin = headerValue(req.headers.origin).trim().replace(/\/$/, "");
  if (!origin || origin !== expected) return false;
  const fetchSite = headerValue(req.headers["sec-fetch-site"]).trim().toLowerCase();
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") return false;
  return true;
}

export async function requireSession(
  req: NextApiRequest,
): Promise<AdminSession | null> {
  return loadSession(readCookie(req, sessionCookieName()));
}

export function clientIp(req: NextApiRequest): string | null {
  const xf = req.headers["x-forwarded-for"];
  if (typeof xf === "string" && xf.length) return xf.split(",")[0].trim();
  return req.socket.remoteAddress || null;
}
