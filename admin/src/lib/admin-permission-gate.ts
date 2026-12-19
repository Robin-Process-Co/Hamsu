import type { AdminSession } from "./admin-auth-service";
import { sessionHasPermission } from "./admin-rbac";

export type PermissionGate =
  | { ok: true }
  | { ok: false; status: 403 | 503; code: string; message: string };

/**
 * Server-side permission check. A lookup failure denies the request.
 * Role title alone is never treated as a grant.
 */
export async function requireExplicitPermission(
  session: AdminSession,
  permission: string,
): Promise<PermissionGate> {
  try {
    const allowed = await sessionHasPermission(session, permission);
    if (!allowed) {
      return {
        ok: false,
        status: 403,
        code: "FORBIDDEN",
        message: `Explicit ${permission} permission required`,
      };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      status: 503,
      code: "PERMISSION_LOOKUP_FAILED",
      message: "Permission lookup failed",
    };
  }
}
