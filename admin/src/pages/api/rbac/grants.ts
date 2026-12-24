import type { NextApiRequest, NextApiResponse } from "next";
import { findUserByUsername } from "../../../lib/admin-idp";
import {
  GRANTABLE_PERMISSION_KEYS,
  grantPermission,
  listActivePermissionGrants,
  revokePermission,
  sessionIsSuperAdminSingleton,
} from "../../../lib/admin-rbac";
import { clientIp, requireSession } from "../../../lib/http";
import { refuseUnconfirmedOperator } from "../../../lib/operator-refusal";

/**
 * Permission-management API (grant/revoke grantable catalog keys).
 * Day-one: singleton super_admin only. Viewing a report does not authorize this API.
 */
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
  if (!(await sessionIsSuperAdminSingleton(session))) {
    res.status(403).json({
      code: "FORBIDDEN",
      message: "Permission administration requires the singleton super_admin",
    });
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

  if ((req.method === "POST" || req.method === "DELETE") && (await refuseUnconfirmedOperator(session, res))) return;

  if (req.method === "POST") {
    const body = (req.body || {}) as Record<string, unknown>;
    const permissionKey = String(body.permissionKey ?? "").trim();
    let granteeId = String(body.granteeKeycloakUserId ?? "").trim();
    const granteeUsername = String(body.granteeUsername ?? "").trim();

    try {
      if (!granteeId && granteeUsername) {
        const user = await findUserByUsername(granteeUsername);
        if (!user?.id) {
          res.status(404).json({ code: "USER_NOT_FOUND", message: "Admin IdP user not found" });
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
      const code = err instanceof Error ? err.message : "GRANT_FAILED";
      const status =
        code === "FORBIDDEN_GRANT_ADMIN"
          ? 403
          : code === "PERMISSION_NOT_GRANTABLE" ||
              code === "GRANTEE_REQUIRED" ||
              code === "CANNOT_GRANT_SELF" ||
              code === "GRANT_ALREADY_ACTIVE"
            ? 400
            : 500;
      res.status(status).json({
        code,
        message:
          code === "PERMISSION_NOT_GRANTABLE"
            ? "Permission key is not grantable"
            : code === "GRANT_ALREADY_ACTIVE"
              ? "An active grant already exists"
              : "Unable to grant permission",
      });
    }
    return;
  }

  if (req.method === "DELETE") {
    const grantId = String(req.query.grantId ?? req.body?.grantId ?? "").trim();
    if (!grantId) {
      res.status(400).json({ code: "GRANT_ID_REQUIRED", message: "grantId is required" });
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
      const code = err instanceof Error ? err.message : "REVOKE_FAILED";
      res.status(code === "GRANT_NOT_FOUND" ? 404 : 500).json({
        code,
        message: code === "GRANT_NOT_FOUND" ? "Grant not found" : "Unable to revoke permission",
      });
    }
    return;
  }

  res.status(405).json({ code: "METHOD_NOT_ALLOWED" });
}
