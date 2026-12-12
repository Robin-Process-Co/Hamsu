import type { NextApiRequest, NextApiResponse } from "next";
import {
  cancelLoginChallenge,
  loginChallengeCookieName,
} from "../../../lib/admin-auth-service";
import {
  clearLoginChallengeCookie,
  readCookie,
} from "../../../lib/http";
import { ensureAdminSchema } from "../../../lib/admin-db";

/**
 * Cancel or inspect the short-lived login TOTP challenge (step-up ticket).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  await ensureAdminSchema();
  const challengeId = readCookie(req, loginChallengeCookieName());

  if (req.method === "GET") {
    if (!challengeId) {
      res.status(200).json({ active: false });
      return;
    }
    // Re-run loginAdmin path without totp to validate challenge still exists.
    const { loginAdmin } = await import("../../../lib/admin-auth-service");
    const result = await loginAdmin({ challengeId });
    if (result.ok && result.requireTotp) {
      res.status(200).json({ active: true, username: result.username });
      return;
    }
    clearLoginChallengeCookie(res);
    res.status(200).json({ active: false });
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
