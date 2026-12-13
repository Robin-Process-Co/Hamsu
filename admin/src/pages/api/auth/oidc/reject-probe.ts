import type { NextApiRequest, NextApiResponse } from "next";
import { decodeJwtPayload } from "../../../../lib/admin-idp";
import { oidcAuthorizationCodeEnabled } from "../../../../lib/oidc-pkce";
import { rejectMainTokenOnAdmin } from "../../../../lib/token-guard";

/**
 * Development spike probe. Returns only whether a presented token is a main-plane
 * token. It does not create a session and does not echo the token.
 * Refused unless the OIDC spike and SPIKE_OIDC_PROBE=1 are both set, and the
 * app env is development or test.
 */
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  const appEnv = String(process.env.HAMSU_APP_ENV || "").toLowerCase();
  const allowed =
    oidcAuthorizationCodeEnabled() &&
    process.env.SPIKE_OIDC_PROBE === "1" &&
    (appEnv === "development" || appEnv === "test");
  if (!allowed) {
    res.status(404).json({ code: "NOT_FOUND" });
    return;
  }
  if (req.method !== "POST") {
    res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
    return;
  }
  const token = String(req.body?.token || "");
  const payload = decodeJwtPayload(token);
  const aud = payload.aud;
  res.status(200).json({
    rejected: rejectMainTokenOnAdmin({
      iss: typeof payload.iss === "string" ? payload.iss : undefined,
      azp: typeof payload.azp === "string" ? payload.azp : undefined,
      aud: typeof aud === "string" || Array.isArray(aud) ? (aud as string | string[]) : undefined,
    }),
  });
}
