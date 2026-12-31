import { requestReview } from "./request-review";

/** Requests to correct whether an account is Iranian or not (D-348). An approval makes the change. */
export const categoryCorrection = requestReview({
  path: "category-corrections", list: "admin.category.list", view: "admin.category.view", target: "category_correction",
  steps: {
    take: { action: "admin.category.take", fields: [] },
    approve: { action: "admin.category.approve", fields: ["answer", "evidenceCheck"] },
    decline: { action: "admin.category.decline", fields: ["answer"] },
  },
});
