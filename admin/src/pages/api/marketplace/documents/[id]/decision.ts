import type { NextApiRequest, NextApiResponse } from "next";
import { forwardMarketCommand, requireMarketCommand } from "../../../../../lib/market-admin";
import { isMarketUuid, marketReason } from "../../../../../lib/market-admin-policy";

/** Content review of one organizer document: approve, or reject with a reason. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const id = req.query.id;
  const target = typeof id === "string" ? id : undefined;
  const access = await requireMarketCommand(req, res, "document.review", "POST", target);
  if (!access) return;
  const input = (req.body ?? {}) as { decision?: unknown; reason?: unknown };
  if (!isMarketUuid(id) || (input.decision !== "approved" && input.decision !== "rejected")) {
    res.status(400).json({ code: "VALIDATION", message: "A document id and a decision are required" });
    return;
  }
  const reason = marketReason(input.reason);
  if (input.decision === "rejected" && !reason) {
    res.status(400).json({ code: "REASON_REQUIRED", message: "A reason of 3 to 2000 characters is required" });
    return;
  }
  await forwardMarketCommand(req, res, access, "document.review", {
    method: "POST",
    path: `/documents/${id.toLowerCase()}/review`,
    body: { decision: input.decision, reason },
    target: id.toLowerCase(),
    auditDetail: { decision: input.decision },
  });
}
