type Environment = Record<string, string | undefined>;

/**
 * The decision on publishing a submitted opportunity, on the Iranian Test/Stage server only
 * (Decision D-362 item 1). Open only when `HAMSU_APP_ENV` is exactly "stage" and
 * `STAGE_OPPORTUNITY_REVIEW_ENABLED` is exactly "true". Read from the environment of the process
 * and from nowhere else; nothing in the repository sets it to "true". Everywhere else approve and
 * reject stay refused for every caller, as before (D-191).
 */
export function stageReviewOpen(env: Environment = process.env): boolean {
  return env.HAMSU_APP_ENV === "stage" && env.STAGE_OPPORTUNITY_REVIEW_ENABLED === "true";
}

/** A start with the setting on outside Stage, or with any other word, is a mistake that must not run. */
export function requireStageReviewSetting(env: Environment = process.env): void {
  const set = env.STAGE_OPPORTUNITY_REVIEW_ENABLED;
  if (set === undefined || set === "false" || stageReviewOpen(env)) return;
  throw new Error("STAGE_OPPORTUNITY_REVIEW_ENABLED may be true on Stage only, and is false everywhere else");
}
