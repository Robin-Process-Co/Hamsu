import type { NextApiRequest, NextApiResponse } from "next";
import { clientIp } from "./http";
import { endRefusedOperatorSession, OPERATOR_REFUSED_BODY } from "./operator-refusal";
import { CommandOutcomeUnknown, OUTCOME_UNKNOWN_BODY } from "./command-delivery";
import { OperatorTokenRefused } from "./operator-token";
import { KycCommandUnavailable, dispatchRepresentativeCommand, type RepresentativeCommand } from "./kyc-command-client";
import { getKycCase, parseEvidenceTime, parseReason, requireKycCapability, reportLostAudit, writeKycAudit } from "./kyc-review";
import { PartiesValidationError, firstQueryValue, isUuid } from "./parties-query";

/**
 * Route of one command about a company's representative (D-290, TD-012). Admin checks current `kyc:decide`,
 * then sends the internal command with the dedicated client token. Browser-supplied operator, role or
 * permission fields are ignored.
 */
export function representativeCommandRoute(name: RepresentativeCommand) {
  const action = `admin.kyc.case.${name.replace(/-/g, "_")}`;
  return async function handler(req: NextApiRequest, res: NextApiResponse) {
    const caseId = firstQueryValue(req.query.caseId);
    const access = await requireKycCapability(req, res, "finalDecision", {
      action,
      method: "POST",
      target: caseId || undefined,
    });
    if (!access) return;
    let reason: string;
    let seen: { identityEvidenceAt?: string } = {};
    try {
      if (!isUuid(caseId)) throw new PartiesValidationError("Case id must be a UUID");
      reason = parseReason(req.body);
      // The operator accepts the evidence they saw, not a newer one.
      if (name === "activate-representative") seen = { identityEvidenceAt: parseEvidenceTime(req.body) };
    } catch {
      res.status(400).json({ code: "VALIDATION", message: "The case, a reason of 1 to 2000 characters or the reviewed evidence is missing" });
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
      const result = await dispatchRepresentativeCommand(access.session, name, { verificationCaseId: caseId, reason, ...seen });
      await writeKycAudit({
        actorId: access.session.keycloakUserId,
        action,
        status: result.status < 300 ? "success" : "failure",
        caseId,
        ipAddress: clientIp(req),
        detail: { identityStatus: result.status, ...((result.body as { outcome?: unknown } | null)?.outcome === "awaiting_second_approval" ? { step: "first_approval" } : {}) },
      }).catch(reportLostAudit(action, caseId, `answered ${result.status}`));
      res.status(result.status).json(result.body);
    } catch (err) {
      await writeKycAudit({
        actorId: access.session.keycloakUserId,
        action,
        status: err instanceof CommandOutcomeUnknown ? "incomplete" : "failure",
        caseId,
        ipAddress: clientIp(req),
        detail: { reason: err instanceof CommandOutcomeUnknown ? "outcome_unknown" : err instanceof OperatorTokenRefused ? "operator_token_refused" : "command_unavailable" },
      }).catch(reportLostAudit(action, caseId, err instanceof CommandOutcomeUnknown ? "outcome_unknown" : "not_executed"));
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
        message: "The command is unavailable. Nothing was changed.",
      });
    }
  };
}
