import type { NextApiRequest, NextApiResponse } from "next";

/**
 * Admin Panel liveness probe.
 * Security: this app must never accept main Keycloak (`hamsu-main`) tokens (D-054 / D-055).
 */
export default function health(
  _req: NextApiRequest,
  res: NextApiResponse<{ status: string; plane: string; service: string }>,
) {
  res.status(200).json({
    status: "ok",
    plane: "admin",
    service: "admin-panel",
  });
}
