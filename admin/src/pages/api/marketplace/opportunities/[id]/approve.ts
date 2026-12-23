import type { NextApiRequest, NextApiResponse } from "next";
import { forwardMarketCommand, requireMarketCommand } from "../../../../../lib/market-admin";
import { isMarketUuid, marketReason } from "../../../../../lib/market-admin-policy";

const NEEDS_REASON = false;

/**
 * Opportunity approve command. The operator comes from the Admin session; operator, role and
 * permission fields sent by the browser are ignored.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const id = req.query.id;
  const target = typeof id === "string" ? id : undefined;
  const access = await requireMarketCommand(req, res, "opportunity.approve", "POST", target);
  if (!access) return;
  if (!isMarketUuid(id)) {
    res.status(400).json({ code: "VALIDATION", message: "Opportunity id must be a UUID" });
    return;
  }
  const reason = marketReason((req.body as { reason?: unknown } | null)?.reason);
  if (NEEDS_REASON && !reason) {
    res.status(400).json({ code: "REASON_REQUIRED", message: "A reason of 3 to 2000 characters is required" });
    return;
  }
  await forwardMarketCommand(req, res, access, "opportunity.approve", {
    method: "POST",
    path: `/opportunities/${id.toLowerCase()}/approve`,
    body: NEEDS_REASON ? { reason } : undefined,
    target: id.toLowerCase(),
  });
}
