import { requestReview } from "./request-review";

/** Requests of people about their own data (D-350). */
export const privacyRequest = requestReview({
  path: "privacy-requests", list: "admin.privacy.list", view: "admin.privacy.view", target: "privacy_request",
  steps: {
    take: { action: "admin.privacy.take", fields: [] },
    answer: { action: "admin.privacy.answer", fields: ["answer", "authorityCheck"] },
    decline: { action: "admin.privacy.decline", fields: ["answer"] },
  },
});
