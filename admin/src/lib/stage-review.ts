/**
 * The decision on publishing a submitted opportunity, on the Iranian Test/Stage server only (Decision D-362
 * item 1). Open only when `HAMSU_APP_ENV` is exactly "stage" and `STAGE_OPPORTUNITY_REVIEW_ENABLED` is exactly
 * "true", as in opportunity-service, which checks the same again. Everywhere else both commands stay refused
 * for every operator (D-191). Read on the server only.
 */
export function stageReviewOpen(env: Record<string, string | undefined> = process.env): boolean {
  return env.HAMSU_APP_ENV === "stage" && env.STAGE_OPPORTUNITY_REVIEW_ENABLED === "true";
}
