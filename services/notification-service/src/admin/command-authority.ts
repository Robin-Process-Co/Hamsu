/**
 * The canonical two-token operator contract (Decisions D-161, D-163) for the Admin routes of
 * this service. Both tokens are verified by the shared library against the delivered Admin
 * keys; with any of its settings missing every command is refused.
 *
 * As for the other command APIs, the Admin backend verifies the operator's grant at that
 * moment and states which key it verified; the command is accepted only when that is the key
 * of the route. The statement alone gives nothing: without both tokens nothing is read.
 */
import { consumeOperatorToken, headerValue, requireAdminCommandCaller } from "@hamsu/shared";
import { logInfo } from "@hamsu/shared";
import { getPool } from "../infra/db";
import { forbidden } from "../infra/errors";
import type { AdminAuthority } from "./authority";

export const commandAuthority: AdminAuthority = {
  authorize: async (req, permission, options) => {
    const caller = requireAdminCommandCaller(req.headers, {
      audience: process.env.NOTIFICATION_COMMAND_AUDIENCE,
      clientIds: process.env.NOTIFICATION_COMMAND_CLIENT_ID,
    });
    if (headerValue(req.headers, "x-admin-permission") !== permission) {
      throw forbidden("PERMISSION_KEY_NOT_APPROVED", "Command was not authorized with the required permission");
    }
    if (options?.sensitive) {
      await consumeOperatorToken(caller, async (sql, params) => (await getPool().query(sql, params as never[])).rowCount ?? 0);
    }
    logInfo("notification-service", "admin_command_authorized", {
      permission, operatorId: caller.operatorId, sessionId: caller.sessionId, clientId: caller.clientId,
    });
    // The role comes from the verified operator token, never from a header.
    return { operatorId: caller.operatorId, superAdmin: caller.realmRoles.includes("super_admin") };
  },
};
