import type { NextApiRequest, NextApiResponse } from "next";
import { oidcAuthorizationCodeEnabled } from "../../../../lib/oidc-pkce";

/** Reports whether the opt-in Authorization Code login is enabled. No secrets. */
export default function handler(_req: NextApiRequest, res: NextApiResponse) {
  res.status(200).json({ enabled: oidcAuthorizationCodeEnabled() });
}
