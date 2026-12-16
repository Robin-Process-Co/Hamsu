import type { EligibilityGateResult } from "./eligibility.service";

/**
 * Decision for a future offer-create write.
 * There is no offer submission controller in opportunity-service or competition-service.
 * Do not treat a client flag or the dashboard eligibility read as this check.
 */
export const OFFER_SUBMISSION_INTEGRATION = {
  service: "opportunity-service",
  operation: null as null,
  missingBecause:
    "No server route creates or submits an offer. Enforcement cannot be attached until that write exists.",
};

export type OfferSubmissionDecision =
  | { allowed: true }
  | { allowed: false; code: "ELIGIBILITY_UNAVAILABLE" | "ELIGIBILITY_BLOCKED" };

/** Fail closed when the eligibility evaluation itself is unavailable. */
export function decideOfferSubmission(
  gate: EligibilityGateResult | null,
): OfferSubmissionDecision {
  if (!gate) {
    return { allowed: false, code: "ELIGIBILITY_UNAVAILABLE" };
  }
  if (!gate.participationAllowed) {
    return { allowed: false, code: "ELIGIBILITY_BLOCKED" };
  }
  return { allowed: true };
}
