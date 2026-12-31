import type { NextApiRequest, NextApiResponse } from "next";
import { EXTENSION_HOURS } from "../../../../../lib/confirmation-review-view";
import { forwardMarketCommand, requireMarketCommand } from "../../../../../lib/market-admin";
import { isMarketUuid, marketReason } from "../../../../../lib/market-admin-policy";

/** The one extension of a confirmation window, with a reason (D-323). The service checks the published limit. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const id = req.query.id;
  const access = await requireMarketCommand(req, res, "result_confirmation.extend", "POST", typeof id === "string" ? id : undefined);
  if (!access) return;
  if (!isMarketUuid(id)) {
    res.status(400).json({ code: "VALIDATION", message: "Allocation id must be a UUID" });
    return;
  }
  const body = req.body as { hours?: unknown; reason?: unknown } | null;
  const reason = marketReason(body?.reason);
  if (!reason) {
    res.status(400).json({ code: "REASON_REQUIRED", message: "A reason of 3 to 2000 characters is required" });
    return;
  }
  const hours = body?.hours;
  if (typeof hours !== "number" || !EXTENSION_HOURS.includes(hours)) {
    res.status(400).json({ code: "EXTENSION_HOURS_INVALID", message: "A whole number of hours from 1 to 24 is required" });
    return;
  }
  await forwardMarketCommand(req, res, access, "result_confirmation.extend", {
    method: "POST", path: `/result-confirmations/${id.toLowerCase()}/extension`, body: { hours, reason }, target: id.toLowerCase(), auditDetail: { hours },
  });
}
