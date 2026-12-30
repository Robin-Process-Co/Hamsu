import { requestReview } from "./request-review";

/** Requests to correct whether an account is Iranian or not (D-348). An approval makes the change. */
export const categoryCorrection = requestReview({
  path: "category-corrections", action: "admin.category", target: "category_correction",
  steps: { take: [], approve: ["answer", "evidenceCheck"], decline: ["answer"] },
});
