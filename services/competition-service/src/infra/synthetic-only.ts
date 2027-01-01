/**
 * Synthetic-only operation (Decision D-362 and the ruling of 2027-01-01 on it): where market and finance
 * steps are open for test accounts only, every command of a signed-in account is refused unless identity
 * reports that account as a listed test account now.
 *
 * The rule is lifted only where the environment is named exactly `development` or `production`, whose own
 * gates decide there. Stage, a missing name and any other name keep it: an environment this service cannot
 * name is treated as one where only test accounts may act.
 */
export function syntheticOnly(env: Record<string, string | undefined> = process.env): boolean {
  return env.HAMSU_APP_ENV !== "development" && env.HAMSU_APP_ENV !== "production";
}

export const SYNTHETIC_ACCOUNT_REQUIRED = "SYNTHETIC_ACCOUNT_REQUIRED";
