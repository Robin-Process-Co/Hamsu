import type { NextApiRequest, NextApiResponse } from "next";

/**
 * Main-plane PWA liveness probe (D-067 style health surface for the Next.js container).
 * Does not authenticate and must not expose secrets or Admin-plane data.
 */
export default function health(
  _req: NextApiRequest,
  res: NextApiResponse<{ status: string; plane: string; service: string }>,
) {
  res.status(200).json({
    status: "ok",
    plane: "main",
    service: "frontend-pwa",
  });
}
