import type { SessionMeResponse } from "@/lib/auth/api";

/**
 * The marketplace pages (M02–M04) are read-only (Decision D-195). Creating an opportunity, the
 * competition workspace and every other command exist only in a build made with
 * NEXT_PUBLIC_MARKET_PREVIEW set to "1": the isolated acceptance in CI, and the Iranian Test/Stage
 * server with synthetic data only (Decision D-299, docker-compose.stage.yml).
 * This flag never grants or refuses access: the services decide every read and every command.
 */
export const MARKET_COMMANDS_ENABLED = process.env.NEXT_PUBLIC_MARKET_PREVIEW === "1";

/**
 * Whether the pages may speak as if this account could complete a marketplace command: only a current test account with a
 * test verification can (D-362). Without an answer, or for any other account, they say that it is not active. Text only;
 * it decides nothing.
 */
export const participationActivated = (me: Pick<SessionMeResponse, "syntheticTest"> | null): boolean =>
  me?.syntheticTest?.current === true && typeof me.syntheticTest.testVerifiedAt === "string";
