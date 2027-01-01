import {
  AdminCommandError, consumeOperatorToken, headerValue, requireAdminCommandCaller, type AdminCommandCaller, type HeaderBag,
} from "@hamsu/shared";
import { getPool } from "./db";

/**
 * Admin reads and commands of contract-service (Decision D-161): the Admin backend calls with its
 * client token and with the operator's own token, and states which permission it verified for the
 * operator. Reads and commands have separate audiences, neither a marketplace one
 * (`Docs/proposals/FEE-settlement-integration.md`): `hamsu-contract-finance-read` for the reads,
 * `hamsu-contract-command` for the commands. A token of one never opens the other, and while both
 * settings name the same audience everything is refused. These routes live under `/internal`,
 * which Kong does not route.
 *
 * The permissions are existing catalog keys (rbac.md §15), granted to nobody by this service:
 * - `payment:confirm` (Decision D-005): the decision on payment evidence, which is the review of a
 *   receipt (taken into review, accepted for confirmation, rejected) and the confirmation itself.
 * - `invoice:view`: the reads.
 * Withdrawing a confirmation and the reconciliation of a period have no entry: they stay closed
 * (Decision D-168). The comparison of one invoice with its payment record is a read of that invoice.
 * A key becomes usable only through a recorded decision and a change to this map; no setting,
 * header or stored value can add one.
 */
const APPROVED_KEYS: Record<string, string> = {
  "receipt.view": "invoice:view",
  "invoice.payment_state": "invoice:view",
  "receipt.review": "payment:confirm",
  "payment.confirm": "payment:confirm",
};

export type CommandKind = "read" | "sensitive";

/** Both tokens, then the exact permission, then single use of the operator token for a sensitive command. */
export async function authorizeCommand(headers: HeaderBag, command: string, kind: CommandKind): Promise<AdminCommandCaller> {
  const read = process.env.CONTRACT_FINANCE_READ_AUDIENCE?.trim();
  const write = process.env.CONTRACT_COMMAND_AUDIENCE?.trim();
  if (read && write && read === write) throw new AdminCommandError("ADMIN_COMMAND_UNCONFIGURED", "Admin command API is not configured", 503);
  const caller = requireAdminCommandCaller(headers, kind === "read"
    ? { audience: read, clientIds: process.env.CONTRACT_FINANCE_READ_CLIENT_ID }
    : { audience: write, clientIds: process.env.CONTRACT_COMMAND_CLIENT_ID });
  const required = Object.prototype.hasOwnProperty.call(APPROVED_KEYS, command) ? APPROVED_KEYS[command] : undefined;
  if (!required || headerValue(headers, "x-admin-permission") !== required) {
    throw new AdminCommandError("PERMISSION_KEY_NOT_APPROVED", "Command was not authorized with the required permission", 403);
  }
  if (kind === "sensitive") {
    await consumeOperatorToken(caller, async (sql, params) => (await getPool().query(sql, params as never[])).rowCount ?? 0);
  }
  // Who acted, through which client and session, with which permission. Never a token.
  console.log(JSON.stringify({
    service: "contract-service", event: "admin_command_authorized", command, permission: required,
    operatorId: caller.operatorId, sessionId: caller.sessionId, clientId: caller.clientId,
    correlationId: headerValue(headers, "x-request-id") ?? null,
  }));
  return caller;
}
