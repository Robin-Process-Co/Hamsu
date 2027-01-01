import {
  AdminCommandError, consumeOperatorToken, headerValue, requireAdminCommandCaller, type AdminCommandCaller, type HeaderBag,
} from "@hamsu/shared";
import { getPool } from "./db";

/**
 * Admin commands of contract-service (Decision D-161): the Admin backend calls with its client
 * token for this service's own audience (`hamsu-contract-command`, never a marketplace audience)
 * and with the operator's own token; it states which permission it verified for the operator.
 * These routes live under `/internal`, which Kong does not route.
 *
 * The permissions are existing catalog keys (rbac.md §15), granted to nobody by this service:
 * - `payment:confirm` (Decision D-005): the decision on payment evidence, which is the review of a
 *   receipt (taken into review, accepted for confirmation, rejected) and the confirmation itself.
 * - `invoice:view`: the reads.
 * Withdrawing a confirmation and reconciliation have no entry: they stay closed (Decision D-168).
 * A key becomes usable only through a recorded decision and a change to this map; no setting,
 * header or stored value can add one.
 */
const APPROVED_KEYS: Record<string, string> = {
  "receipt.view": "invoice:view",
  "receipt.review": "payment:confirm",
  "payment.confirm": "payment:confirm",
};

export type CommandKind = "read" | "sensitive";

/** Both tokens, then the exact permission, then single use of the operator token for a sensitive command. */
export async function authorizeCommand(headers: HeaderBag, command: string, kind: CommandKind): Promise<AdminCommandCaller> {
  const caller = requireAdminCommandCaller(headers, {
    audience: process.env.CONTRACT_COMMAND_AUDIENCE,
    clientIds: process.env.CONTRACT_COMMAND_CLIENT_ID,
  });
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
