import { randomUUID } from "crypto";
import { query } from "./admin-db";
import { writeAdminAudit } from "./admin-audit";
import type { AdminSession } from "./admin-auth-service";

/** Permission Catalog key — SMTP connection settings + write-only credential replace (D-128 / D-129). */
export const SMTP_MANAGE = "smtp:manage";

/** Permission Catalog key — registration verification-email delivery report (D-133). */
export const REGISTRATION_EMAIL_DELIVERY_VIEW = "registration_email_delivery:view";

/** Permission Catalog key — Finnotech credential and service settings (D-139). */
export const FINNOTECH_MANAGE = "finnotech:manage";

/** Permission Catalog key — read-only Admin users directory (D-142). */
export const IDENTITY_USERS_VIEW = "identity:users:view";

/** Permission Catalog key — read-only Admin organizations directory (D-142). */
export const IDENTITY_ORGANIZATIONS_VIEW = "identity:organizations:view";

/** Permission Catalog key — KYC/KYB review queues and case workspace view (D-144 amendment). */
export const KYC_QUEUE_VIEW = "kyc:queue:view";

/** Permission Catalog key — preliminary review: request missing information (D-144 amendment). */
export const KYC_PRELIMINARY_REVIEW = "kyc:preliminary:review";

/**
 * Keys that may be explicitly granted via the permission-management page.
 * Holding a grantable key does not authorize administering grants.
 */
export const GRANTABLE_PERMISSION_KEYS: readonly string[] = [
  SMTP_MANAGE,
  FINNOTECH_MANAGE,
  REGISTRATION_EMAIL_DELIVERY_VIEW,
  IDENTITY_USERS_VIEW,
  IDENTITY_ORGANIZATIONS_VIEW,
  KYC_QUEUE_VIEW,
  KYC_PRELIMINARY_REVIEW,
];

/** Day-one defaults for built-in `super_admin` (`rbac.md` §15). Not granted by other titles. */
const SUPER_ADMIN_DAY_ONE_PERMISSIONS: readonly string[] = [
  "kyc:decide",
  "audit:view",
  "audit:export",
  "opportunity:cancel",
  "fx:resolve_hold",
  "organizer:clear_under_review",
  "organizer:reset_self_cancel_count",
  SMTP_MANAGE,
  FINNOTECH_MANAGE,
  REGISTRATION_EMAIL_DELIVERY_VIEW,
  IDENTITY_USERS_VIEW,
  IDENTITY_ORGANIZATIONS_VIEW,
  KYC_QUEUE_VIEW,
  KYC_PRELIMINARY_REVIEW,
];


/**
 * Authoritative approved Permission Catalog of the Admin plane (`Docs/rbac.md`): the `super_admin` day-one
 * defaults and the explicitly grantable keys. A key is never valid merely because it is stored in the database.
 */
export const APPROVED_PERMISSION_KEYS: readonly string[] = [
  ...new Set([...SUPER_ADMIN_DAY_ONE_PERMISSIONS, ...GRANTABLE_PERMISSION_KEYS]),
];

export function isGrantablePermission(key: unknown): key is string {
  return typeof key === "string" && GRANTABLE_PERMISSION_KEYS.includes(key);
}

export function isApprovedPermission(key: unknown): key is string {
  return typeof key === "string" && APPROVED_PERMISSION_KEYS.includes(key);
}

/** A persisted grant row, as far as permission resolution needs it. */
export type PersistedGrant = { grantId: string; permissionKey: unknown };

/**
 * Pure effective-permission rule (fail closed):
 * - the singleton Super Admin receives the day-one defaults;
 * - an active explicit grant counts only when its key is a grantable catalog key, which is the only kind
 *   `grantPermission` writes. Unknown, unapproved (including uncatalogued marketplace command keys) or
 *   malformed keys, and catalog keys reserved to the Super Admin defaults, never become effective.
 * Ignored rows are returned by grant id so they can be audited and revoked; nothing is deleted.
 */
export function effectivePermissions(input: {
  isSuperAdminSingleton: boolean;
  grants: readonly PersistedGrant[];
}): { permissions: string[]; ineffectiveGrantIds: string[] } {
  const granted = new Set<string>();
  if (input.isSuperAdminSingleton) {
    for (const p of SUPER_ADMIN_DAY_ONE_PERMISSIONS) granted.add(p);
  }
  const ineffectiveGrantIds: string[] = [];
  for (const g of input.grants) {
    if (isGrantablePermission(g.permissionKey)) granted.add(g.permissionKey);
    else ineffectiveGrantIds.push(g.grantId);
  }
  return { permissions: [...granted], ineffectiveGrantIds };
}

/** Grant ids already audited by this process, so a stale row is recorded once, not on every request. */
const auditedIneffectiveGrants = new Set<string>();

/**
 * Records that persisted grants were ignored. Only the grant id is written: the stored key is free text
 * of unknown origin and is not copied into the audit trail or logs. An audit failure never widens access;
 * the row is retried on a later request.
 */
async function auditIneffectiveGrants(session: AdminSession, grantIds: readonly string[]): Promise<void> {
  for (const grantId of grantIds) {
    if (auditedIneffectiveGrants.has(grantId)) continue;
    try {
      await writeAdminAudit({
        adminActorId: session.keycloakUserId,
        action: "admin.permission.grant_ineffective",
        status: "denied",
        targetResourceId: grantId,
        detail: { grantId, reason: "permission_key_not_in_approved_catalog" },
      });
      auditedIneffectiveGrants.add(grantId);
    } catch {
      // Access is already denied for this row; the audit is retried on a later request.
    }
  }
}

/**
 * Resolves effective Admin permissions for a session.
 * Singleton Super Admin receives day-one defaults; additional keys require an active
 * explicit grant row. Holding a capability alone does not authorize onward delegation.
 */
export async function resolveAdminPermissions(
  session: AdminSession,
): Promise<string[]> {
  const singleton = await query<{ keycloak_user_id: string }>(
    `SELECT keycloak_user_id FROM admin_super_admin_singleton
     WHERE singleton_key = 'super_admin' AND keycloak_user_id = $1`,
    [session.keycloakUserId],
  );

  const { rows } = await query<{ grant_id: string; permission_key: unknown }>(
    `SELECT grant_id, permission_key FROM admin_permission_grant
     WHERE grantee_keycloak_user_id = $1
       AND revoked_at IS NULL`,
    [session.keycloakUserId],
  );
  const result = effectivePermissions({
    isSuperAdminSingleton: Boolean(singleton.rows[0]),
    grants: rows.map((r) => ({ grantId: r.grant_id, permissionKey: r.permission_key })),
  });
  if (result.ineffectiveGrantIds.length > 0) {
    await auditIneffectiveGrants(session, result.ineffectiveGrantIds);
  }
  return result.permissions;
}

export async function sessionHasPermission(
  session: AdminSession,
  permission: string,
): Promise<boolean> {
  if (!isApprovedPermission(permission)) return false;
  const perms = await resolveAdminPermissions(session);
  return perms.includes(permission);
}

/** Permission administration (grant/revoke) is day-one super_admin only — not implied by view keys. */
export async function sessionIsSuperAdminSingleton(
  session: AdminSession,
): Promise<boolean> {
  const singleton = await query<{ keycloak_user_id: string }>(
    `SELECT keycloak_user_id FROM admin_super_admin_singleton
     WHERE singleton_key = 'super_admin' AND keycloak_user_id = $1`,
    [session.keycloakUserId],
  );
  return Boolean(singleton.rows[0]);
}

export type PermissionGrantRow = {
  grantId: string;
  granteeKeycloakUserId: string;
  permissionKey: string;
  grantedByKeycloakUserId: string;
  grantedAt: string;
  /** False when the stored key is not a grantable catalog key: the row grants nothing and can be revoked. */
  effective: boolean;
};

export async function listActivePermissionGrants(): Promise<PermissionGrantRow[]> {
  const { rows } = await query<{
    grant_id: string;
    grantee_keycloak_user_id: string;
    permission_key: string;
    granted_by_keycloak_user_id: string;
    granted_at: Date;
  }>(
    `SELECT grant_id, grantee_keycloak_user_id, permission_key,
            granted_by_keycloak_user_id, granted_at
     FROM admin_permission_grant
     WHERE revoked_at IS NULL
     ORDER BY granted_at DESC
     LIMIT 200`,
  );
  return rows.map((r) => ({
    grantId: r.grant_id,
    granteeKeycloakUserId: r.grantee_keycloak_user_id,
    permissionKey: r.permission_key,
    grantedByKeycloakUserId: r.granted_by_keycloak_user_id,
    grantedAt: new Date(r.granted_at).toISOString(),
    effective: isGrantablePermission(r.permission_key),
  }));
}

export async function grantPermission(input: {
  actor: AdminSession;
  granteeKeycloakUserId: string;
  permissionKey: string;
  ipAddress?: string | null;
}): Promise<PermissionGrantRow> {
  if (!(await sessionIsSuperAdminSingleton(input.actor))) {
    throw new Error("FORBIDDEN_GRANT_ADMIN");
  }
  if (!isGrantablePermission(input.permissionKey)) {
    throw new Error("PERMISSION_NOT_GRANTABLE");
  }
  const grantee = input.granteeKeycloakUserId.trim();
  if (!grantee) throw new Error("GRANTEE_REQUIRED");
  if (grantee === input.actor.keycloakUserId) {
    throw new Error("CANNOT_GRANT_SELF");
  }

  const existing = await query<{ grant_id: string }>(
    `SELECT grant_id FROM admin_permission_grant
     WHERE grantee_keycloak_user_id = $1
       AND permission_key = $2
       AND revoked_at IS NULL
     LIMIT 1`,
    [grantee, input.permissionKey],
  );
  if (existing.rows[0]) {
    throw new Error("GRANT_ALREADY_ACTIVE");
  }

  const grantId = randomUUID();
  await query(
    `INSERT INTO admin_permission_grant (
       grant_id, grantee_keycloak_user_id, permission_key,
       granted_by_keycloak_user_id, granted_at, revoked_at
     ) VALUES ($1,$2,$3,$4,NOW(),NULL)`,
    [grantId, grantee, input.permissionKey, input.actor.keycloakUserId],
  );

  await writeAdminAudit({
    adminActorId: input.actor.keycloakUserId,
    action: "admin.permission.grant",
    status: "success",
    targetResourceId: `${input.permissionKey}:${grantee}`,
    ipAddress: input.ipAddress,
    detail: {
      permissionKey: input.permissionKey,
      granteeKeycloakUserId: grantee,
    },
  });

  return {
    grantId,
    granteeKeycloakUserId: grantee,
    permissionKey: input.permissionKey,
    grantedByKeycloakUserId: input.actor.keycloakUserId,
    grantedAt: new Date().toISOString(),
    effective: true,
  };
}

export async function revokePermission(input: {
  actor: AdminSession;
  grantId: string;
  ipAddress?: string | null;
}): Promise<void> {
  if (!(await sessionIsSuperAdminSingleton(input.actor))) {
    throw new Error("FORBIDDEN_GRANT_ADMIN");
  }
  const { rows } = await query<{
    grant_id: string;
    permission_key: string;
    grantee_keycloak_user_id: string;
  }>(
    `UPDATE admin_permission_grant
     SET revoked_at = NOW()
     WHERE grant_id = $1 AND revoked_at IS NULL
     RETURNING grant_id, permission_key, grantee_keycloak_user_id`,
    [input.grantId],
  );
  const row = rows[0];
  if (!row) throw new Error("GRANT_NOT_FOUND");

  await writeAdminAudit({
    adminActorId: input.actor.keycloakUserId,
    action: "admin.permission.revoke",
    status: "success",
    targetResourceId: `${row.permission_key}:${row.grantee_keycloak_user_id}`,
    ipAddress: input.ipAddress,
    detail: {
      permissionKey: row.permission_key,
      granteeKeycloakUserId: row.grantee_keycloak_user_id,
      grantId: row.grant_id,
    },
  });
}
