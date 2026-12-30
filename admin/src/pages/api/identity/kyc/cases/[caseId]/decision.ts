import type { NextApiRequest, NextApiResponse } from "next";
import { clientIp } from "../../../../../../lib/http";
import { endRefusedOperatorSession, OPERATOR_REFUSED_BODY } from "../../../../../../lib/operator-refusal";
import { CommandOutcomeUnknown, OUTCOME_UNKNOWN_BODY } from "../../../../../../lib/command-delivery";
import { OperatorTokenRefused } from "../../../../../../lib/operator-token";
import {
  KycCommandUnavailable,
  dispatchFinalKycDecision,
  finalKycCommandFromInput,
} from "../../../../../../lib/kyc-command-client";
import { getKycCase, requireKycCapability, reportLostAudit, writeKycAudit } from "../../../../../../lib/kyc-review";
import { firstQueryValue, isUuid } from "../../../../../../lib/parties-query";

/**
 * D-141 final decision. Admin checks current `kyc:decide`, then sends the command with
 * the dedicated client token. Browser-supplied operator, role or permission fields are ignored.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const caseId = firstQueryValue(req.query.caseId);
  const access = await requireKycCapability(req, res, "finalDecision", {
    action: "admin.kyc.case.final_decision",
    method: "POST",
    target: caseId || undefined,
  });
  if (!access) return;
  if (!isUuid(caseId)) {
    res.status(400).json({ code: "VALIDATION", message: "Case id must be a UUID" });
    return;
  }
  let command;
  try {
    command = finalKycCommandFromInput({
      ...(req.body && typeof req.body === "object" ? req.body : {}),
      verificationCaseId: caseId,
    });
    if (command.reason.length > 2000) throw new Error("VALIDATION");
  } catch {
    res.status(400).json({ code: "VALIDATION", message: "Outcome and a reason are required" });
    return;
  }
  try {
    // Only approved §3.2.2 case kinds may be decided here (D-144).
    if (!(await getKycCase(caseId))) {
      res.status(404).json({ code: "NOT_FOUND", message: "Case not found" });
      return;
    }
  } catch {
    res.status(503).json({ code: "IDENTITY_READ_UNAVAILABLE", message: "Case lookup failed. Nothing was changed." });
    return;
  }
  try {
    const result = await dispatchFinalKycDecision(access.session, command);
    await writeKycAudit({
      actorId: access.session.keycloakUserId,
      action: "admin.kyc.case.final_decision",
      status: result.status < 300 ? "success" : "failure",
      caseId,
      ipAddress: clientIp(req),
      // A first approval of a company case is not the decision.
      detail: { outcome: command.outcome, identityStatus: result.status, ...((result.body as { outcome?: unknown } | null)?.outcome === "awaiting_second_approval" ? { step: "first_approval" } : {}) },
    }).catch(reportLostAudit("admin.kyc.case.final_decision", caseId, `answered ${result.status}`));
    res.status(result.status).json(result.body);
  } catch (err) {
    await writeKycAudit({
      actorId: access.session.keycloakUserId,
      action: "admin.kyc.case.final_decision",
      status: err instanceof CommandOutcomeUnknown ? "incomplete" : "failure",
      caseId,
      ipAddress: clientIp(req),
      detail: { outcome: command.outcome, reason: err instanceof CommandOutcomeUnknown ? "outcome_unknown" : err instanceof OperatorTokenRefused ? "operator_token_refused" : "command_unavailable" },
    }).catch(reportLostAudit("admin.kyc.case.final_decision", caseId, err instanceof CommandOutcomeUnknown ? "outcome_unknown" : "not_executed"));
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
      message: "Final decisions are unavailable. Nothing was changed.",
    });
  }
}
