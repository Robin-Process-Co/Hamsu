import { type AdminCommandCaller, consumeOperatorToken, headerValue, type HeaderBag, requireAdminCommandCaller } from "@hamsu/shared";
import { getPool } from "./db";
import { badRequest, forbidden } from "./errors";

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
  "opportunity.review": "opportunity:review", // D-191: the two reads; approve and reject stay closed (D-018)
  // Decision D-149: four independent keys.
  "catalog.read": "catalog:view",
  "catalog.manage": "catalog:manage",
  "catalog.publish_template": "catalog:publish",
  "document.review": "opportunity_document:review",
  // Decision D-361: the report read. Export has its own key, which is not released.
  "report_market.view": "report_market:view",
};

/**
 * Report reads (Decisions D-357, D-361): the two read keys are in the map above. The two export
 * keys are approved by name only and have no entry, so every export read is refused for everyone
 * until the Admin-side export controls exist (D-361 item 4, D-192 item 3). The service gives no
 * role a way past the key: who holds it is decided by the central authorization of the Admin plane.
 */

/**
 * The Admin backend states which permission it verified for the operator. The service
 * accepts the command only when that is the approved key for this command.
 *
 * Commands whose key is still OPEN are refused for everyone. A key becomes usable only
 * through a recorded owner decision and a change to the map above: no environment variable,
 * header or stored value can add one or move a command to another key.
 */
export function requireCommandPermission(command: string, statedPermission: unknown): string {
  const required = Object.prototype.hasOwnProperty.call(APPROVED_KEYS, command) ? APPROVED_KEYS[command] : undefined;
  if (!required) {
    throw forbidden("PERMISSION_KEY_NOT_APPROVED", "No approved permission exists for this command");
  }
  if (statedPermission !== required) {
    throw forbidden("PERMISSION_KEY_NOT_APPROVED", "Command was not authorized with the required permission");
  }
  return required;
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
