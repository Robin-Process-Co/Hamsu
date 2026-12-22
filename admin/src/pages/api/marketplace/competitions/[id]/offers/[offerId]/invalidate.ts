import type { NextApiRequest, NextApiResponse } from "next";
import { forwardMarketCommand, requireMarketCommand } from "../../../../../../../lib/market-admin";
import { isMarketUuid, marketReason } from "../../../../../../../lib/market-admin-policy";

/**
 * Exceptional invalidation of an offer (competition-rules.md §15.2). Needs a reason and the
 * recorded impact on the calculation. Refused until its permission key is approved.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const { id, offerId } = req.query;
  const target = typeof offerId === "string" ? offerId : undefined;
  const access = await requireMarketCommand(req, res, "offer.invalidate", "POST", target);
  if (!access) return;
  if (!isMarketUuid(id) || !isMarketUuid(offerId)) {
    res.status(400).json({ code: "VALIDATION", message: "Competition and offer ids must be UUIDs" });
    return;
  }
  const body = (req.body ?? {}) as { reason?: unknown; calculationImpact?: unknown };
  const reason = marketReason(body.reason);
  const calculationImpact = marketReason(body.calculationImpact);
  if (!reason || !calculationImpact) {
    res.status(400).json({ code: "REASON_REQUIRED", message: "A reason and the calculation impact are required" });
    return;
  }
  await forwardMarketCommand(req, res, access, "offer.invalidate", {
    method: "POST",
    path: `/competitions/${id.toLowerCase()}/offers/${offerId.toLowerCase()}/invalidate`,
    body: { reason, calculationImpact },
    target: offerId.toLowerCase(),
    auditDetail: { opportunityId: id.toLowerCase() },
  });
}
