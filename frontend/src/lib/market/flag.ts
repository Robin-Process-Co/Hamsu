/**
 * The marketplace pages (M02–M04) are read-only (Decision D-195). Creating an opportunity, the
 * competition workspace and every other command exist only in a build made with
 * NEXT_PUBLIC_MARKET_PREVIEW set to "1": the isolated acceptance in CI, and the Iranian Test/Stage
 * server with synthetic data only (Decision D-299, docker-compose.stage.yml).
 * This flag never grants or refuses access: the services decide every read and every command.
 */
export const MARKET_COMMANDS_ENABLED = process.env.NEXT_PUBLIC_MARKET_PREVIEW === "1";

/**
 * Whether any account may complete a marketplace command. identity-service still answers
 * PARTICIPATION_NOT_ACTIVATED for every one, so a page that shows the forms says so first. It becomes true in
 * the change that opens participation for the listed test accounts on Test/Stage. Text only; it decides nothing.
 */
export const PARTICIPATION_ACTIVATED: boolean = false;
