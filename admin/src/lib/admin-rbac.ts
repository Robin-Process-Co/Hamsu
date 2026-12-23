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

/** Permission Catalog key — view the product catalog, templates and catalog audit (D-149). */
export const CATALOG_VIEW = "catalog:view";

/** Permission Catalog key — edit categories, products, reference lists and draft templates (D-149). */
export const CATALOG_MANAGE = "catalog:manage";

/** Permission Catalog key — publish a draft specification template written by someone else (D-149, D-150). */
export const CATALOG_PUBLISH = "catalog:publish";

/** Permission Catalog key — review opportunity documents before publication (D-149). */
export const OPPORTUNITY_DOCUMENT_REVIEW = "opportunity_document:review";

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
  // D-149: grant-only. They are deliberately absent from the day-one defaults below.
  CATALOG_VIEW,
  CATALOG_MANAGE,
  CATALOG_PUBLISH,
  OPPORTUNITY_DOCUMENT_REVIEW,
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

export function isGrantablePermission(key: string): boolean {
  return GRANTABLE_PERMISSION_KEYS.includes(key);
}

/**
 * Resolves effective Admin permissions for a session.
 * Singleton Super Admin receives day-one defaults; additional keys require an active
 * explicit grant row. Holding a capability alone does not authorize onward delegation.
 */
export async function resolveAdminPermissions(
  session: AdminSession,
): Promise<string[]> {
  const granted = new Set<string>();

  const singleton = await query<{ keycloak_user_id: string }>(
    `SELECT keycloak_user_id FROM admin_super_admin_singleton
     WHERE singleton_key = 'super_admin' AND keycloak_user_id = $1`,
    [session.keycloakUserId],
  );
  if (singleton.rows[0]) {
    for (const p of SUPER_ADMIN_DAY_ONE_PERMISSIONS) granted.add(p);
  }

  const { rows } = await query<{ permission_key: string }>(
    `SELECT permission_key FROM admin_permission_grant
     WHERE grantee_keycloak_user_id = $1
       AND revoked_at IS NULL`,
    [session.keycloakUserId],
  );
  for (const row of rows) {
    if (row.permission_key) granted.add(row.permission_key);
  }

  return [...granted];
}

export async function sessionHasPermission(
  session: AdminSession,
  permission: string,
): Promise<boolean> {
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
