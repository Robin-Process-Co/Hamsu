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
 * Category of a permission identifier in the Admin runtime catalog. Runtime authorization comes only from
 * this code allowlist; `Docs/rbac.md` §15 is the authority it follows, but text in a document never
 * authorizes anything at runtime, and neither does a key's presence in the database.
 * - `grantable`: approved and operationally grantable through the audited Admin grant path.
 * - `restricted`: approved, but under special grant restrictions: no operational Admin grant path, so they
 *   are held as `super_admin` day-one defaults or through an explicit audited grant made outside the
 *   permissions page (`Docs/rbac.md` §15: "Grantable" by explicit grant). Keys in `superAdminOnly` are held
 *   only by the singleton Super Admin (D-078); a stored grant row never makes them effective.
 * - `proposed`: named in a proposal, not approved. Never effective.
 * - `reserved`: role titles and wildcard forms. Never a permission.
 * - `unresolved`: capability boundaries whose key the owner has not approved. Never effective.
 * - `unknown`: anything else, including malformed or misspelled stored values.
 */
export type PermissionCategory = "grantable" | "restricted" | "proposed" | "reserved" | "unresolved" | "unknown";

export type PermissionCatalog = {
  readonly grantable: readonly string[];
  readonly restricted: readonly string[];
  /** Restricted keys that only the singleton Super Admin may hold. */
  readonly superAdminOnly: readonly string[];
  readonly proposed: readonly string[];
  readonly reserved: readonly string[];
  readonly unresolved: readonly string[];
};

/** The Admin runtime catalog (`Docs/rbac.md` §15; TASK 13F effective-permission validation). */
export const PERMISSION_CATALOG: PermissionCatalog = {
  grantable: GRANTABLE_PERMISSION_KEYS,
  restricted: [
    ...SUPER_ADMIN_DAY_ONE_PERMISSIONS.filter((k) => !GRANTABLE_PERMISSION_KEYS.includes(k)),
    "payment:confirm",
  ],
  // D-078: FX hold resolution requires `super_admin` holding fx:resolve_hold.
  superAdminOnly: ["fx:resolve_hold"],
  // No proposed key exists on this revision. Marketplace keys enter `grantable` only with their decision.
  proposed: [],
  // "Role title alone is never treated as a grant" (admin-permission-gate.ts).
  reserved: ["super_admin", "admin"],
  // Marketplace command boundaries with no approved key (Docs/rbac.md, marketplace section): opportunity
  // review, approval and rejection, competition monitoring and offer invalidation. Listed so that a stored
  // row with any of these identifiers is recognised and refused, never approved by accident.
  unresolved: [
    "opportunity:review",
    "opportunity:approve",
    "opportunity:reject",
    "competition:monitor",
    "competition:view",
    "offer:invalidate",
  ],
};

const KEY_SHAPE = /^[a-z][a-z_]*(?::[a-z][a-z_]*)+$/;

export function classifyPermission(key: unknown, catalog: PermissionCatalog = PERMISSION_CATALOG): PermissionCategory {
  if (typeof key !== "string") return "unknown";
  if (key.includes("*") || catalog.reserved.includes(key)) return "reserved";
  if (!KEY_SHAPE.test(key)) return "unknown";
  if (catalog.unresolved.includes(key)) return "unresolved";
  if (catalog.proposed.includes(key)) return "proposed";
  if (catalog.grantable.includes(key)) return "grantable";
  if (catalog.restricted.includes(key)) return "restricted";
  return "unknown";
}

/** Approved keys: grantable or restricted. Nothing else can be held. */
export const APPROVED_PERMISSION_KEYS: readonly string[] = [
  ...new Set([...PERMISSION_CATALOG.grantable, ...PERMISSION_CATALOG.restricted]),
];

export function isGrantablePermission(key: unknown): key is string {
  return classifyPermission(key) === "grantable";
}

export function isApprovedPermission(key: unknown): key is string {
  const category = classifyPermission(key);
  return category === "grantable" || category === "restricted";
}

/** A persisted grant row, as far as permission resolution needs it. */
export type PersistedGrant = { grantId: string; permissionKey: unknown };

export type IneffectiveGrant = { grantId: string; category: PermissionCategory };

/** Whether an active explicit grant row for this key may be effective. */
export function explicitGrantAllowed(key: unknown, catalog: PermissionCatalog = PERMISSION_CATALOG): key is string {
  const category = classifyPermission(key, catalog);
  if (category === "grantable") return true;
  return category === "restricted" && !catalog.superAdminOnly.includes(key as string);
}

/**
 * Pure effective-permission rule (fail closed):
 * - the singleton Super Admin receives the day-one defaults, which are all approved catalog keys;
 * - an active explicit grant counts when its key is `grantable`, or `restricted` and not Super-Admin-only.
 *   Proposed, reserved, unresolved and unknown keys never become effective, and neither do
 *   Super-Admin-only keys through a row.
 * Ignored rows are returned with their category so they can be audited and revoked; nothing is deleted.
 */
export function effectivePermissions(input: {
  isSuperAdminSingleton: boolean;
  grants: readonly PersistedGrant[];
  catalog?: PermissionCatalog;
}): { permissions: string[]; ineffective: IneffectiveGrant[] } {
  const catalog = input.catalog ?? PERMISSION_CATALOG;
  const granted = new Set<string>();
  if (input.isSuperAdminSingleton) {
    for (const p of SUPER_ADMIN_DAY_ONE_PERMISSIONS) {
      const category = classifyPermission(p, catalog);
      if (category === "grantable" || category === "restricted") granted.add(p);
    }
  }
  const ineffective: IneffectiveGrant[] = [];
  for (const g of input.grants) {
    if (explicitGrantAllowed(g.permissionKey, catalog)) granted.add(g.permissionKey);
    else ineffective.push({ grantId: g.grantId, category: classifyPermission(g.permissionKey, catalog) });
  }
  return { permissions: [...granted], ineffective };
}

/** Grant ids already audited by this process, so a stale row is recorded once, not on every request. */
const auditedIneffectiveGrants = new Set<string>();

/**
 * Records that persisted grants were ignored. Only the grant id and its category are written: the stored key is free text
 * of unknown origin and is not copied into the audit trail or logs. An audit failure never widens access;
 * the row is retried on a later request.
 */
async function auditIneffectiveGrants(session: AdminSession, grants: readonly IneffectiveGrant[]): Promise<void> {
  for (const { grantId, category } of grants) {
    if (auditedIneffectiveGrants.has(grantId)) continue;
    try {
      await writeAdminAudit({
        adminActorId: session.keycloakUserId,
        action: "admin.permission.grant_ineffective",
        status: "denied",
        targetResourceId: grantId,
        detail: { grantId, category, reason: "permission_key_not_effective" },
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
  if (result.ineffective.length > 0) {
    await auditIneffectiveGrants(session, result.ineffective);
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
  /** False when the stored key may not be held through a grant row: the row grants nothing and can be revoked. */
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
    effective: explicitGrantAllowed(r.permission_key),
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
