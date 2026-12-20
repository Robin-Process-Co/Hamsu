import type { NextApiRequest, NextApiResponse } from "next";
import { clientIp } from "../../../../../../lib/http";
import { getKycCase, parseReason, requireKycCapability, writeKycAudit } from "../../../../../../lib/kyc-review";
import { firstQueryValue, isUuid, PartiesValidationError } from "../../../../../../lib/parties-query";
import { sendPartiesError } from "../../../../../../lib/parties-http";
import { identitySupportFetch } from "../../../../../../lib/support-api";

/**
 * D-144 preliminary review: return a submitted case for correction. Not a final
 * decision. Uses the operator's Admin IdP token (D-060); identity re-checks the realm role.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const caseId = firstQueryValue(req.query.caseId);
  const access = await requireKycCapability(req, res, "preliminaryReview", {
    action: "admin.kyc.case.request_missing_information",
    method: "POST",
    target: caseId || undefined,
  });
  if (!access) return;
  try {
    if (!isUuid(caseId)) throw new PartiesValidationError("Case id must be a UUID");
    const reason = parseReason(req.body);
    if (!(await getKycCase(caseId, false))) {
      res.status(404).json({ code: "NOT_FOUND", message: "Case not found" });
      return;
    }
    const token = access.session.accessToken;
    if (!token) {
      res.status(401).json({ code: "UNAUTHORIZED", message: "Sign in again to continue" });
      return;
    }
    let result: { status: number; body: unknown };
    try {
      result = await identitySupportFetch(
        `/api/v1/identity/support/verification/cases/${caseId}/request-missing-information`,
        { method: "POST", token, body: { reason } },
      );
    } catch {
      res.status(503).json({ code: "IDENTITY_UNAVAILABLE", message: "Identity service is unreachable" });
      return;
    }
    await writeKycAudit({
      actorId: access.session.keycloakUserId,
      action: "admin.kyc.case.request_missing_information",
      status: result.status < 300 ? "success" : "failure",
      caseId,
      ipAddress: clientIp(req),
      detail: { identityStatus: result.status },
    });
    res.status(result.status).json(result.body);
  } catch (err) {
    sendPartiesError(res, err);
  }
}
