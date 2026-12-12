import type { NextApiRequest, NextApiResponse } from "next";
import { loadSession, sessionCookieName, type AdminSession } from "./admin-auth-service";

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

export function setSessionCookie(res: NextApiResponse, sessionId: string): void {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `${sessionCookieName()}=${encodeURIComponent(sessionId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${12 * 60 * 60}${secure}`,
  );
}

export function clearSessionCookie(res: NextApiResponse): void {
  res.setHeader(
    "Set-Cookie",
    `${sessionCookieName()}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
  );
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
