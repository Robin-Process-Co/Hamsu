import type { EligibilityGateResult } from "./eligibility.service";

/**
 * Decision helper for a future offer-create write.
 * This is not write enforcement. No controller calls it.
 * Do not treat a client flag or GET /verification/eligibility as the gate.
 *
 * Owning write: Docs/competition-rules.md (D-105) stores the offer head and
 * offer_version in PG-competition, so the handler belongs in competition-service.
 * Docs/opportunity-publishing.md owns the terms shown before submission;
 * opportunity-service also has no create/submit route.
 * Docs/kyc-eligibility.md requires the eligibility gate before an offer is accepted.
 */
export const OFFER_SUBMISSION_INTEGRATION = {
  service: "competition-service",
  publishingService: "opportunity-service",
  operation: null as null,
  wireAt:
    "The first authoritative offer create/submit handler in competition-service must call decideOfferSubmission with a server-side eligibility evaluation for the authenticated actor and the relevant legal entity, and must fail closed when that evaluation throws.",
  testsWhenWired: [
    "eligible actor and legal entity accepted",
    "incomplete check rejected",
    "company evidence without representative authority rejected",
    "unavailable eligibility evaluation rejected",
  ],
  missingBecause:
    "BLOCKED: Docs/offer-submission-contract-draft.md is not an approved write contract. competition-service has no offer create route. A policy helper is not write enforcement.",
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
