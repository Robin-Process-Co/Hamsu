import type { NextApiRequest, NextApiResponse } from "next";
import { forwardMarketCommand, requireMarketCommand } from "../../../../../lib/market-admin";
import { isMarketUuid, marketReason } from "../../../../../lib/market-admin-policy";

/** Closes a case in review by hand, with a reason, and releases its allocation (D-323, D-353). The service checks the state of the case. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const id = req.query.id;
  const access = await requireMarketCommand(req, res, "result_confirmation.cancel", "POST", typeof id === "string" ? id : undefined);
  if (!access) return;
  if (!isMarketUuid(id)) {
    res.status(400).json({ code: "VALIDATION", message: "Allocation id must be a UUID" });
    return;
  }
  const reason = marketReason((req.body as { reason?: unknown } | null)?.reason);
  if (!reason) {
    res.status(400).json({ code: "REASON_REQUIRED", message: "A reason of 3 to 2000 characters is required" });
    return;
  }
  await forwardMarketCommand(req, res, access, "result_confirmation.cancel", {
    method: "POST", path: `/result-confirmations/${id.toLowerCase()}/cancellation`, body: { reason }, target: id.toLowerCase(),
  });
}
