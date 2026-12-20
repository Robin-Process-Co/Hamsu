import type { NextApiRequest, NextApiResponse } from "next";
import { clientIp } from "../../../../../lib/http";
import { getKycCase, requireKycCapability, writeKycAudit } from "../../../../../lib/kyc-review";
import { firstQueryValue } from "../../../../../lib/parties-query";
import { sendPartiesError } from "../../../../../lib/parties-http";

/**
 * D-144 §3.2.3 case workspace (reached from the queue). Provider evidence is
 * returned only to holders of current `kyc:decide`.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const caseId = firstQueryValue(req.query.caseId);
  const access = await requireKycCapability(req, res, "queueAccess", {
    action: "admin.kyc.case.view",
    method: "GET",
    target: caseId || undefined,
  });
  if (!access) return;
  try {
    const detail = await getKycCase(caseId, access.capabilities.finalDecision);
    if (!detail) {
      res.status(404).json({ code: "NOT_FOUND", message: "Case not found" });
      return;
    }
    await writeKycAudit({
      actorId: access.session.keycloakUserId,
      action: "admin.kyc.case.view",
      status: "success",
      caseId,
      ipAddress: clientIp(req),
      detail: { evidenceIncluded: access.capabilities.finalDecision },
    });
    res.status(200).json({ case: detail, capabilities: access.capabilities });
  } catch (err) {
    sendPartiesError(res, err);
  }
}
