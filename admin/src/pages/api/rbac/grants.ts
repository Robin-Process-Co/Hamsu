import type { NextApiRequest, NextApiResponse } from "next";
import { reportLostRecord, writeAdminAudit } from "../../../lib/admin-audit";
import { findUserById, findUserByUsername } from "../../../lib/admin-idp";
import {
  GRANTABLE_PERMISSION_KEYS,
  grantPermission,
  isApprovedPermission,
  listActivePermissionGrants,
  revokePermission,
  sessionIsSuperAdminSingleton,
} from "../../../lib/admin-rbac";
import { PANEL_OUTCOME_UNKNOWN } from "../../../lib/panel-write";
import { adminMutationOriginAllowed, clientIp, requireSession } from "../../../lib/http";
import { refuseUnconfirmedOperator } from "../../../lib/operator-refusal";

/**
 * Permission-management API (grant/revoke grantable catalog keys).
 * Day-one: singleton super_admin only. Viewing a report does not authorize this API.
 */
/** Refusals decided before anything is written. Any other failure may have come after the commit. */
const GRANT_REFUSALS = new Set(["FORBIDDEN_GRANT_ADMIN", "PERMISSION_NOT_GRANTABLE", "GRANTEE_REQUIRED", "CANNOT_GRANT_SELF", "GRANT_ALREADY_ACTIVE"]);

/** Only an identifier is copied into the record of a refusal, never other text of the caller. */
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const idOnly = (name: string, value: string) => (UUID.test(value) ? { [name]: value } : {});

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const session = await requireSession(req);
  if (!session) {
    res.status(401).json({ code: "UNAUTHORIZED", message: "Admin session required" });
    return;
  }
  if (session.state !== "active") {
    res.status(403).json({ code: "SETUP_INCOMPLETE", message: "Complete Admin setup first" });
    return;
  }
  const write = req.method === "POST" || req.method === "DELETE";
  /** Records a refused change. A lost record never turns the refusal into anything else. */
  const record = async (reason: string, detail: Record<string, unknown> = {}) => {
    const action = req.method === "POST" ? "admin.permission.grant" : "admin.permission.revoke";
    await writeAdminAudit({
      adminActorId: session.keycloakUserId,
      action,
      status: "denied",
      ipAddress: clientIp(req),
      detail: { reason, ...detail },
    }).catch(reportLostRecord(action));
  };
  const refuse = async (status: number, code: string, message: string, detail: Record<string, unknown> = {}) => {
    if (write) await record(code, detail);
    res.status(status).json({ code, message });
  };
  if (write && !adminMutationOriginAllowed(req)) {
    await refuse(403, "ORIGIN_REJECTED", "Cross-origin request rejected");
    return;
  }
  if (!(await sessionIsSuperAdminSingleton(session))) {
    await refuse(403, "FORBIDDEN", "Permission administration requires the singleton super_admin");
    return;
  }

  if (req.method === "GET") {
    const grants = await listActivePermissionGrants();
    res.status(200).json({
      grantableKeys: GRANTABLE_PERMISSION_KEYS,
      grants,
    });
    return;
  }

  if (write && (await refuseUnconfirmedOperator(session, res))) {
    await record("operator_not_confirmed");
    return;
  }

  if (req.method === "POST") {
    const body = (req.body || {}) as Record<string, unknown>;
    const permissionKey = String(body.permissionKey ?? "").trim();
    let granteeId = String(body.granteeKeycloakUserId ?? "").trim();
    const granteeUsername = String(body.granteeUsername ?? "").trim();
    // The stated key is free text: only a known key is copied into the record of a refusal.
    const about = { ...(isApprovedPermission(permissionKey) ? { permissionKey } : {}), ...idOnly("granteeKeycloakUserId", granteeId) };

    try {
      if (granteeId || granteeUsername) {
        // However the account was named, the identity provider confirms it before anything is stored.
        const user = await (async () => {
          const id = granteeId || (await findUserByUsername(granteeUsername))?.id;
          return id ? findUserById(id) : null;
        })().catch(() => undefined);
        if (user === undefined) {
          await refuse(503, "IDENTITY_UNAVAILABLE", "The account could not be looked up. Nothing was granted.", about);
          return;
        }
        if (!user) {
          await refuse(404, "USER_NOT_FOUND", "Admin IdP user not found", about);
          return;
        }
        if (!user.enabled) {
          await refuse(400, "ACCOUNT_DISABLED", "The account is disabled. Nothing was granted.", { ...about, granteeKeycloakUserId: user.id });
          return;
        }
        granteeId = user.id;
      }
      const granted = await grantPermission({
        actor: session,
        granteeKeycloakUserId: granteeId,
        permissionKey,
        ipAddress: clientIp(req),
      });
      res.status(201).json({ grant: granted });
    } catch (err) {
      const code = err instanceof Error && GRANT_REFUSALS.has(err.message) ? err.message : "COMMAND_OUTCOME_UNKNOWN";
      const status =
        code === "FORBIDDEN_GRANT_ADMIN"
          ? 403
          : code === "PERMISSION_NOT_GRANTABLE" ||
              code === "GRANTEE_REQUIRED" ||
              code === "CANNOT_GRANT_SELF" ||
              code === "GRANT_ALREADY_ACTIVE"
            ? 400
            : 500;
      if (status === 500) {
        // Not a refusal: the change may have been stored.
        res.status(500).json({ code, message: PANEL_OUTCOME_UNKNOWN });
        return;
      }
      await refuse(
        status,
        code,
        code === "PERMISSION_NOT_GRANTABLE"
          ? "Permission key is not grantable"
          : code === "GRANT_ALREADY_ACTIVE"
            ? "An active grant already exists"
            : "Unable to grant permission",
        granteeId ? { ...about, granteeKeycloakUserId: granteeId } : about,
      );
    }
    return;
  }

  if (req.method === "DELETE") {
    const grantId = String(req.query.grantId ?? req.body?.grantId ?? "").trim();
    if (!grantId) {
      await refuse(400, "GRANT_ID_REQUIRED", "grantId is required");
      return;
    }
    try {
      await revokePermission({
        actor: session,
        grantId,
        ipAddress: clientIp(req),
      });
      res.status(200).json({ revoked: true });
    } catch (err) {
      if (err instanceof Error && err.message === "GRANT_NOT_FOUND") {
        await refuse(404, "GRANT_NOT_FOUND", "Grant not found", idOnly("grantId", grantId));
        return;
      }
      res.status(500).json({ code: "COMMAND_OUTCOME_UNKNOWN", message: PANEL_OUTCOME_UNKNOWN });
    }
    return;
  }

  res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
}
