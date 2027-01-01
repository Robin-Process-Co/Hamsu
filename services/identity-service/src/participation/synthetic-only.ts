import { ForbiddenException } from "@nestjs/common";
import { query } from "../db";
import { testStanding } from "./synthetic-account";

/**
 * Where only test accounts may act (D-362). Lifted only in an environment named exactly `development` or `production`,
 * whose own gates decide there. Stage, a missing name and any other name keep it. The market services ask the same.
 */
export const syntheticOnly = (env: Record<string, string | undefined> = process.env): boolean =>
  env.HAMSU_APP_ENV !== "development" && env.HAMSU_APP_ENV !== "production";

/** Asked for every command: the account has to be a listed test account at that moment. */
export async function requireSyntheticAccount(userAccountId: string, on: typeof query = query): Promise<void> {
  if (!syntheticOnly() || (await testStanding(userAccountId, on)).listed) return;
  throw new ForbiddenException({ code: "SYNTHETIC_ACCOUNT_REQUIRED", message: "Only listed test accounts may do this here" });
}
