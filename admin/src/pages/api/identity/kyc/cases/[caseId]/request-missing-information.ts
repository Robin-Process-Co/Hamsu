import type { NextApiRequest, NextApiResponse } from "next";
import { clientIp } from "../../../../../../lib/http";
import { endRefusedOperatorSession, OPERATOR_REFUSED_BODY } from "../../../../../../lib/operator-refusal";
import { CommandOutcomeUnknown, OUTCOME_UNKNOWN_BODY } from "../../../../../../lib/command-delivery";
import { OperatorTokenRefused } from "../../../../../../lib/operator-token";
import { KycCommandUnavailable, dispatchRequestMissingInformation } from "../../../../../../lib/kyc-command-client";
import { getKycCase, parseReason, requireKycCapability, reportLostAudit, writeKycAudit } from "../../../../../../lib/kyc-review";
import { PartiesValidationError, firstQueryValue, isUuid } from "../../../../../../lib/parties-query";

/**
 * D-144 preliminary review: return a submitted case to the applicant for correction.
 * Not a final decision. Admin checks current `kyc:preliminary:review`, then sends the internal
 * command with the dedicated client token (same channel as D-141). Browser-supplied operator,
 * role or permission fields are ignored.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const caseId = firstQueryValue(req.query.caseId);
  const access = await requireKycCapability(req, res, "preliminaryReview", {
    action: "admin.kyc.case.request_missing_information",
    method: "POST",
    target: caseId || undefined,
  });
  if (!access) return;
  let reason: string;
  try {
    if (!isUuid(caseId)) throw new PartiesValidationError("Case id must be a UUID");
    reason = parseReason(req.body);
  } catch {
    res.status(400).json({ code: "VALIDATION", message: "A reason of 1 to 2000 characters is required" });
    return;
  }
  try {
    if (!(await getKycCase(caseId))) {
      res.status(404).json({ code: "NOT_FOUND", message: "Case not found" });
      return;
    }
  } catch {
    res.status(503).json({ code: "IDENTITY_READ_UNAVAILABLE", message: "Case lookup failed. Nothing was changed." });
    return;
  }
  try {
    const result = await dispatchRequestMissingInformation(access.session, { verificationCaseId: caseId, reason });
    await writeKycAudit({
      actorId: access.session.keycloakUserId,
      action: "admin.kyc.case.request_missing_information",
      status: result.status < 300 ? "success" : "failure",
      caseId,
      ipAddress: clientIp(req),
      detail: { identityStatus: result.status },
    }).catch(reportLostAudit("admin.kyc.case.request_missing_information", caseId, `answered ${result.status}`));
    res.status(result.status).json(result.body);
  } catch (err) {
    await writeKycAudit({
      actorId: access.session.keycloakUserId,
      action: "admin.kyc.case.request_missing_information",
      status: err instanceof CommandOutcomeUnknown ? "incomplete" : "failure",
      caseId,
      ipAddress: clientIp(req),
      detail: { reason: err instanceof CommandOutcomeUnknown ? "outcome_unknown" : err instanceof OperatorTokenRefused ? "operator_token_refused" : "command_unavailable" },
    }).catch(reportLostAudit("admin.kyc.case.request_missing_information", caseId, err instanceof CommandOutcomeUnknown ? "outcome_unknown" : "not_executed"));
    if (err instanceof OperatorTokenRefused) {
      await endRefusedOperatorSession(access.session);
      res.status(401).json(OPERATOR_REFUSED_BODY);
      return;
    }
    if (err instanceof CommandOutcomeUnknown) {
      res.status(504).json(OUTCOME_UNKNOWN_BODY);
      return;
    }
    res.status(503).json({
      code: err instanceof KycCommandUnavailable ? err.code : "KYC_COMMAND_UNAVAILABLE",
      message: "Preliminary review is unavailable. Nothing was changed.",
    });
  }
}
