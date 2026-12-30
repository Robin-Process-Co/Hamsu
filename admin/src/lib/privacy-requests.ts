import { requestReview } from "./request-review";

/** Requests of people about their own data (D-350). */
export const privacyRequest = requestReview({
  path: "privacy-requests", action: "admin.privacy", target: "privacy_request",
  steps: { take: [], answer: ["answer", "authorityCheck"], decline: ["answer"] },
});
