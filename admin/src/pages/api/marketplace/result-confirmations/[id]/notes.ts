import type { NextApiRequest, NextApiResponse } from "next";
import { forwardMarketCommand, requireMarketCommand } from "../../../../../lib/market-admin";
import { isMarketUuid, marketReason } from "../../../../../lib/market-admin-policy";

/** Records a reviewer's note. It changes nothing but the record of the case (D-323). */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const id = req.query.id;
  const access = await requireMarketCommand(req, res, "result_confirmation.review", "POST", typeof id === "string" ? id : undefined);
  if (!access) return;
  if (!isMarketUuid(id)) {
    res.status(400).json({ code: "VALIDATION", message: "Allocation id must be a UUID" });
    return;
  }
  const note = marketReason((req.body as { note?: unknown } | null)?.note);
  if (!note) {
    res.status(400).json({ code: "NOTE_REQUIRED", message: "A note of 3 to 2000 characters is required" });
    return;
  }
  await forwardMarketCommand(req, res, access, "result_confirmation.review", {
    method: "POST", path: `/result-confirmations/${id.toLowerCase()}/notes`, body: { note }, target: id.toLowerCase(),
  });
}
