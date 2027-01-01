import { type AdminCommandCaller, consumeOperatorToken, headerValue, type HeaderBag, requireAdminCommandCaller } from "@hamsu/shared";
import { getPool } from "./db";
import { badRequest, forbidden, unavailable } from "./errors";

/**
 * Internal marketplace commands of the Admin Panel (Decisions D-141, D-149, D-161, D-163).
 *
 * The caller proves itself with the marketplace command client's service token and with the
 * operator's own token; the operator is taken from that token only. The API has its own
 * client and audience: no KYC credential, audience or grant is accepted here.
 *
 * These routes live under `/internal/marketplace`, which Kong does not route.
 */
export type CommandKind = "read" | "sensitive";

/**
 * Permission Catalog keys (rbac.md §15) that already exist for marketplace commands.
 * A command absent from this map has no approved key.
 */
const APPROVED_KEYS: Record<string, string> = {
  "opportunity.cancel": "opportunity:cancel",
  "competition.view": "competition:monitor", // D-192: read only, without participant data
  // Decision D-323: four separate keys, none granted automatically.
  "result_confirmation.view": "result_confirmation:view",
  "result_confirmation.review": "result_confirmation:review",
  "result_confirmation.extend": "result_confirmation:extend",
  "result_confirmation.cancel": "result_confirmation:cancel",
};

/**
 * Names proposed for the report reads. Decision D-357 approves the reports, not these keys: no
 * recorded owner decision approves them, so they are not in the map above and every request for
 * these commands is refused. A name opens only by moving into that map after such a decision.
 */
const PROPOSED_KEYS: Record<string, string> = {
  "report_market.view": "report_market:view",
  "report_market.export": "report_market:export",
  "report_finance.view": "report_finance:view",
  "report_finance.export": "report_finance:export",
};
let proposedKeysOpen = false;
/**
 * Tests only. Lets the integration tests exercise the report reads under the proposed names.
 * Nothing in the service calls it, and no setting, header or stored value reaches it.
 */
export function openProposedKeysForTest(open: boolean): void {
  proposedKeysOpen = open;
}

/**
 * The Admin backend states which permission it verified for the operator. The service
 * accepts the command only when that is the approved key for this command.
 *
 * Commands whose key is still OPEN are refused for everyone. A key becomes usable only
 * through a recorded owner decision and a change to the map above: no environment variable,
 * header or stored value can add one or move a command to another key.
 */
export function requireCommandPermission(command: string, statedPermission: unknown): string {
  const has = (map: Record<string, string>) => Object.prototype.hasOwnProperty.call(map, command);
  const required = has(APPROVED_KEYS) ? APPROVED_KEYS[command] : proposedKeysOpen && has(PROPOSED_KEYS) ? PROPOSED_KEYS[command] : undefined;
  if (!required) {
    throw forbidden("PERMISSION_KEY_NOT_APPROVED", "No approved permission exists for this command");
  }
  if (statedPermission !== required) {
    throw forbidden("PERMISSION_KEY_NOT_APPROVED", "Command was not authorized with the required permission");
  }
  return required;
}

/**
 * Decision D-168: withdrawing a payment confirmation belongs to the singleton Super Admin
 * alone and is not a Permission Catalog key. A service can only know who the operator is
 * from a token the Admin IdP signed for that operator (Decision D-161). The operator token
 * is checked for the marketplace commands above, but no check exists yet that the operator
 * is the singleton Super Admin, and a header written by the caller proves nothing. So the
 * financial commands are closed: every request is refused here, whatever it states. They
 * open only with that check and the owner's approval of the correction workflow.
 */
export function refuseFinancialCommand(): never {
  throw unavailable("FINANCIAL_COMMAND_DISABLED", "This command is not available until operator authentication is integrated");
}

/**
 * Decision D-205 (item 2): the invoice issuance control belongs to the Super Admin alone. It is
 * not a Permission Catalog key and cannot be assigned, so the command map above has no entry
 * for it and `X-Admin-Permission` is not read.
 *
 * The command has its own client and audience (`hamsu-admin-competition-finance-command`,
 * `hamsu-competition-finance-command`): a token for the marketplace commands is not accepted
 * here, and neither setting may repeat the marketplace one. Unset or repeated settings refuse
 * every request. The Super Admin is proven by the realm role inside the verified operator
 * token (Decision D-161), as `authorizeSuperAdminCommand` of identity-service does.
 */
export async function authorizeFinanceSuperAdmin(headers: HeaderBag, command: string, kind: CommandKind): Promise<AdminCommandCaller> {
  const audience = process.env.COMPETITION_FINANCE_COMMAND_AUDIENCE;
  const clientIds = process.env.COMPETITION_FINANCE_COMMAND_CLIENT_ID;
  const marketClients = (process.env.MARKET_COMMAND_CLIENT_ID || "").split(",").map((c) => c.trim()).filter(Boolean);
  const sharesMarketClient = (clientIds || "").split(",").some((c) => marketClients.includes(c.trim()));
  if (!audience || !clientIds || audience === process.env.MARKET_COMMAND_AUDIENCE || sharesMarketClient) {
    throw unavailable("FINANCIAL_COMMAND_DISABLED", "This command is not configured");
  }
  const caller = requireAdminCommandCaller(headers, { audience, clientIds });
  if (!caller.realmRoles.includes("super_admin")) {
    throw forbidden("SUPER_ADMIN_ONLY", "This command is limited to the Super Admin");
  }
  if (kind === "sensitive") {
    await consumeOperatorToken(caller, async (sql, params) => (await getPool().query(sql, params as never[])).rowCount ?? 0);
  }
  // Who acted, through which client and session. Never a token.
  console.log(JSON.stringify({
    service: process.env.SERVICE_NAME, event: "admin_command_authorized", command, permission: "super_admin",
    operatorId: caller.operatorId, sessionId: caller.sessionId, clientId: caller.clientId,
    correlationId: headerValue(headers, "x-request-id") ?? null,
  }));
  return caller;
}

export function requireReason(value: unknown): string {
  const reason = typeof value === "string" ? value.trim() : "";
  if (reason.length < 3 || reason.length > 2000) {
    throw badRequest("REASON_REQUIRED", "A recorded reason is required");
  }
  return reason;
}

/**
 * Authorizes one command: both tokens, then the exact permission, then single use of the
 * operator token for a sensitive command. A read may reuse its token until it expires.
 */
export async function authorizeCommand(headers: HeaderBag, command: string, kind: CommandKind): Promise<AdminCommandCaller> {
  const caller = requireAdminCommandCaller(headers, {
    audience: process.env.MARKET_COMMAND_AUDIENCE,
    clientIds: process.env.MARKET_COMMAND_CLIENT_ID,
  });
  const permission = requireCommandPermission(command, headerValue(headers, "x-admin-permission"));
  if (kind === "sensitive") {
    await consumeOperatorToken(caller, async (sql, params) => (await getPool().query(sql, params as never[])).rowCount ?? 0);
  }
  // Who acted, through which client and session, with which permission. Never a token.
  console.log(JSON.stringify({
    service: process.env.SERVICE_NAME, event: "admin_command_authorized", command, permission,
    operatorId: caller.operatorId, sessionId: caller.sessionId, clientId: caller.clientId,
    correlationId: headerValue(headers, "x-request-id") ?? null,
  }));
  return caller;
}
