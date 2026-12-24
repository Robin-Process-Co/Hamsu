import type { NextApiRequest, NextApiResponse } from "next";
import { endSession, sessionCookieName } from "../../../lib/admin-auth-service";
import { clearSessionCookie, readCookie } from "../../../lib/http";
import { forgetOperatorTokens } from "../../../lib/operator-token";

/**
 * Signs out of the panel. `identityProviderSignedOut` is false when the identity provider did not
 * confirm the end of its own session: the panel session is over all the same, but the caller must
 * not present this as a sign-out everywhere.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return;
  }
  // By the cookie itself, not by a loaded session: loading needs the identity provider.
  const sessionId = readCookie(req, sessionCookieName());
  if (sessionId) forgetOperatorTokens(sessionId);
  const { identityProviderSignedOut } = await endSession(sessionId);
  clearSessionCookie(res);
  res.status(200).json({ ok: true, identityProviderSignedOut });
}
