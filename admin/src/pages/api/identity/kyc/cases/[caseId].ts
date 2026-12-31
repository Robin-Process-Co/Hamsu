import type { NextApiRequest, NextApiResponse } from "next";
import { approvesAlone } from "../../../../../lib/approval-mode";
import { clientIp } from "../../../../../lib/http";
import { getKycCase, requireKycCapability, writeKycAudit } from "../../../../../lib/kyc-review";
import { firstQueryValue } from "../../../../../lib/parties-query";
import { sendPartiesError } from "../../../../../lib/parties-http";

/**
 * D-144 §3.2.3 case workspace. Readable with queue access (closed until D-124 records a key)
 * or with current `kyc:decide`, since a final decider must see the case being decided.
 * Visual KYC scores are not stored (no approved field), so none are returned.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const caseId = firstQueryValue(req.query.caseId);
  const access = await requireKycCapability(req, res, ["queueAccess", "preliminaryReview", "finalDecision"], {
    action: "admin.kyc.case.view",
    method: "GET",
    target: caseId || undefined,
  });
  if (!access) return;
  try {
    const detail = await getKycCase(caseId, access.session.keycloakUserId);
    if (!detail) {
      res.status(404).json({ code: "NOT_FOUND", message: "Case not found" });
      return;
    }
    const alone = await approvesAlone(access.session, "company_approval");
    await writeKycAudit({
      actorId: access.session.keycloakUserId,
      action: "admin.kyc.case.view",
      status: "success",
      caseId,
      ipAddress: clientIp(req),
    });
    res.status(200).json({ case: { ...detail, approvesAlone: alone }, capabilities: access.capabilities });
  } catch (err) {
    sendPartiesError(res, err);
  }
}
