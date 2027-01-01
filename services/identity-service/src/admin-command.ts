import { ForbiddenException } from "@nestjs/common";
import {
  type AdminCommandCaller, consumeOperatorToken, headerValue, type HeaderBag, logInfo, requireAdminCommandCaller,
} from "@hamsu/shared";
import { query } from "./db";

/**
 * Admin commands of identity-service (Decisions D-141, D-161, D-163). Every route lives under
 * `internal/identity`, which Kong does not route, and needs the command client's service token
 * together with the operator's own token. The operator is that token's subject.
 */
export type CommandKind = "read" | "sensitive";

/**
 * Commands with a Permission Catalog key (rbac.md §15). The Admin backend states the key it
 * verified for this operator; the command runs only with exactly that key.
 */
const COMMAND_KEYS = {
  "kyc.final_decision": "kyc:decide",
  "kyc.activate_representative": "kyc:decide",
  "kyc.deactivate_representative": "kyc:decide",
  "kyc.request_new_video": "kyc:decide",
  "kyc.repeat_identity_inquiry": "kyc:decide",
  "kyc.request_missing_information": "kyc:preliminary:review",
  "documents.scan_status": "system_monitoring:view",
  "legal_text.read": "legal_text:view",
  "legal_text.write": "legal_text:manage",
  "legal_text.publish": "legal_text:publish",
  "evidence_policy.prepare": "kyc:evidence_policy:prepare",
  "evidence_policy.approve": "kyc:evidence_policy:approve",
} as const;
export type KeyedCommand = keyof typeof COMMAND_KEYS;

function callerOf(headers: HeaderBag): AdminCommandCaller {
  return requireAdminCommandCaller(headers, {
    audience: process.env.KYC_COMMAND_AUDIENCE,
    clientIds: process.env.KYC_COMMAND_CLIENT_ID,
  });
}

async function admit(headers: HeaderBag, caller: AdminCommandCaller, command: string, basis: string, kind: CommandKind) {
  if (kind === "sensitive") await consumeOperatorToken(caller, async (sql, params) => (await query(sql, params)).rowCount);
  // Who acted, through which client and session, on which basis. Never a token.
  logInfo("identity-service", "admin_command_authorized", {
    command, permission: basis, operatorId: caller.operatorId, sessionId: caller.sessionId, clientId: caller.clientId,
    correlationId: headerValue(headers, "x-request-id") ?? null,
  });
  return caller;
}

const refused = (message: string) => new ForbiddenException({ code: "PERMISSION_KEY_NOT_APPROVED", message });

/**
 * The Super Admin is the one person for whom both hold: the realm role inside the verified operator token, and the
 * statement of the Admin backend that this session is its recorded single Super Admin. Either alone is not enough.
 */
const isSuperAdmin = (headers: HeaderBag, caller: AdminCommandCaller): boolean =>
  caller.realmRoles.includes("super_admin") && headerValue(headers, "x-admin-super-admin") === "true";

export async function authorizeKeyedCommand(
  headers: HeaderBag, command: KeyedCommand, kind: CommandKind,
): Promise<AdminCommandCaller & { superAdmin: boolean }> {
  const caller = callerOf(headers);
  const key = COMMAND_KEYS[command];
  if (headerValue(headers, "x-admin-permission") !== key) throw refused("The command was not authorized with the permission it needs");
  return { ...(await admit(headers, caller, command, key, kind)), superAdmin: isSuperAdmin(headers, caller) };
}

/**
 * Identity support operations have no catalogued permission key yet (D-124). Until the owner
 * approves one they stay with the Super Admin (`isSuperAdmin`). A stated permission is not looked at.
 */
export async function authorizeSuperAdminCommand(headers: HeaderBag, command: string, kind: CommandKind): Promise<AdminCommandCaller> {
  const caller = callerOf(headers);
  if (!isSuperAdmin(headers, caller)) throw refused("No approved permission exists for this command; it is limited to the Super Admin");
  return admit(headers, caller, command, "super_admin", kind);
}
