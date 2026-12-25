import { randomUUID } from "crypto";
import { query, withAdminTransaction } from "./admin-db";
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

/** Permission Catalog key — view settings, drafts, published versions, audit and synchronization status (D-154). */
export const CONFIG_VIEW = "config:view";

/** Permission Catalog key — create, edit, submit and withdraw configuration drafts (D-154). */
export const CONFIG_MANAGE = "config:manage";

/** Permission Catalog key — approve or reject a configuration draft written by someone else (D-154). */
export const CONFIG_APPROVE = "config:approve";

/** Permission Catalog key — publish approved configuration drafts as a new version (D-154). */
export const CONFIG_PUBLISH = "config:publish";

/**
 * TASK 15 communications and support keys (D-173, approved 2026-12-24). No role holds them by
 * default, `super_admin` included. The permissions page grants them only where
 * `COMMUNICATION_GRANTS_ENABLED=true`, which stays unset until acceptance (owner decision of 2026-12-25).
 */
export const COMMUNICATION_PERMISSIONS: readonly string[] = [
  "communications:view",
  "communications:recipients_manage",
  "communications:templates_manage",
  "communications:templates_publish",
  "communications:channels_manage",
  "communications:delivery_view",
  "communications:delivery_retry",
  "support:view",
  "support:handle",
  "support:assign",
  "support:manage",
  "support:reports_view",
];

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
  // D-154: grant-only and independent of each other. Absent from the day-one defaults below.
  CONFIG_VIEW,
  CONFIG_MANAGE,
  CONFIG_APPROVE,
  CONFIG_PUBLISH,
  // Canonical grant workflow, closed by default until the acceptance gates pass.
  ...(process.env.COMMUNICATION_GRANTS_ENABLED === "true" ? COMMUNICATION_PERMISSIONS : []),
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
 * Permission lifecycle (`Docs/rbac.md` §15). Five facts are kept apart:
 * 1. Approved permission: the key is `delegable` or `restricted` below.
 * 2. Default role assignment: `SUPER_ADMIN_DAY_ONE_PERMISSIONS`, held by the singleton Super Admin.
 * 3. Eligibility for explicit delegation: `delegable` keys, under their decisions. `restricted` keys are
 *    approved but may not be delegated (D-078).
 * 4. Operational grant/revoke interface: `GRANTABLE_PERMISSION_KEYS`, the keys the permissions page can
 *    grant today. A delegable key outside that list is not non-grantable: its grant workflow is not built
 *    yet. A database row written by other means is not an authorized grant mechanism.
 * 5. Effective active grant: an unrevoked grant row for a delegable key.
 * Runtime authorization comes only from this code allowlist. Text in a document, or a key's presence in
 * the database, never authorizes anything. Categories:
 * - `delegable`: approved and eligible for explicit delegation.
 * - `restricted`: approved, with a special grant restriction set by an owner decision.
 * - `proposed`: named in a proposal, not approved. Never effective.
 * - `reserved`: role titles and wildcard forms. Never a permission.
 * - `unresolved`: capability boundaries whose key the owner has not approved. Never effective.
 * - `unknown`: anything else, including malformed or misspelled stored values.
 */
export type PermissionCategory = "delegable" | "restricted" | "proposed" | "reserved" | "unresolved" | "unknown";

/**
 * Approved keys that their decisions allow to be delegated by explicit grant, but that have no grant/revoke
 * interface yet (`Docs/rbac.md` §15). Their grant workflow is an open item, not a restriction.
 */
export const DELEGABLE_WITHOUT_GRANT_INTERFACE: readonly string[] = [
  "kyc:decide", // D-076
  "audit:view", // D-071
  "audit:export", // D-071
  "opportunity:cancel", // D-075
  "organizer:clear_under_review", // §15
  "organizer:reset_self_cancel_count", // D-081
  "payment:confirm", // D-005
  ...COMMUNICATION_PERMISSIONS, // D-173
];

export type PermissionCatalog = {
  readonly delegable: readonly string[];
  readonly restricted: readonly string[];
  /** Delegable keys that the permissions page can grant and revoke. */
  readonly grantInterface: readonly string[];
  readonly proposed: readonly string[];
  readonly reserved: readonly string[];
  readonly unresolved: readonly string[];
};

/** The Admin runtime catalog (`Docs/rbac.md` §15; TASK 13F effective-permission validation). */
export const PERMISSION_CATALOG: PermissionCatalog = {
  delegable: [...new Set([...GRANTABLE_PERMISSION_KEYS, ...DELEGABLE_WITHOUT_GRANT_INTERFACE])],
  // D-078: FX hold resolution requires the singleton `super_admin` holding fx:resolve_hold; never delegated.
  restricted: ["fx:resolve_hold"],
  grantInterface: GRANTABLE_PERMISSION_KEYS,
  // No proposed key exists on this revision. Marketplace keys enter the catalog only with their decision.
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
  if (catalog.restricted.includes(key)) return "restricted";
  if (catalog.delegable.includes(key)) return "delegable";
  return "unknown";
}

/** Approved keys: delegable or restricted. Nothing else can be held. */
export const APPROVED_PERMISSION_KEYS: readonly string[] = [
  ...new Set([...PERMISSION_CATALOG.delegable, ...PERMISSION_CATALOG.restricted]),
];

export function isApprovedPermission(key: unknown, catalog: PermissionCatalog = PERMISSION_CATALOG): key is string {
  const category = classifyPermission(key, catalog);
  return category === "delegable" || category === "restricted";
}

/** Whether the permissions page can grant this key: delegable and with a grant interface. */
export function hasGrantInterface(key: unknown, catalog: PermissionCatalog = PERMISSION_CATALOG): key is string {
  return classifyPermission(key, catalog) === "delegable" && catalog.grantInterface.includes(key as string);
}

export type PersistedGrant = { grantId: string; permissionKey: unknown };

export type IneffectiveGrant = { grantId: string; category: PermissionCategory };

/** Whether an active explicit grant row for this key is effective: only delegable keys. */
export function explicitGrantAllowed(key: unknown, catalog: PermissionCatalog = PERMISSION_CATALOG): key is string {
  return classifyPermission(key, catalog) === "delegable";
}

/**
 * Pure effective-permission rule (fail closed):
 * - the singleton Super Admin receives the day-one defaults, which are all approved catalog keys;
 * - an active explicit grant counts only when its key is `delegable`. Restricted keys (D-078) never count
 *   through a row; proposed, reserved, unresolved and unknown keys never count at all.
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
      if (isApprovedPermission(p, catalog)) granted.add(p);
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
     ORDER BY granted_at DESC`,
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

/** One change of access at a time: what a change checks is still true when it is written. */
const LOCK_ACCESS_CHANGES = "SELECT pg_advisory_xact_lock(hashtextextended('admin_permission_grant', 0))";

export async function grantPermission(input: {
  actor: AdminSession;
  granteeKeycloakUserId: string;
  permissionKey: string;
  ipAddress?: string | null;
}): Promise<PermissionGrantRow> {
  if (!(await sessionIsSuperAdminSingleton(input.actor))) {
    throw new Error("FORBIDDEN_GRANT_ADMIN");
  }
  if (!hasGrantInterface(input.permissionKey)) {
    throw new Error("PERMISSION_NOT_GRANTABLE");
  }
  const grantee = input.granteeKeycloakUserId.trim();
  if (!grantee) throw new Error("GRANTEE_REQUIRED");
  if (grantee === input.actor.keycloakUserId) {
    throw new Error("CANNOT_GRANT_SELF");
  }

  const grantId = randomUUID();
  // The grant and its audit record are written together or not at all.
  await withAdminTransaction(async (client) => {
    await client.query(LOCK_ACCESS_CHANGES);
    const existing = await client.query<{ grant_id: string }>(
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
    await client.query(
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
      client,
    });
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

/**
 * Ends the permission, not only the named row: every active grant of the same key to the same
 * account is revoked, so a second row stored earlier cannot keep the permission alive.
 */
export async function revokePermission(input: {
  actor: AdminSession;
  grantId: string;
  ipAddress?: string | null;
}): Promise<void> {
  if (!(await sessionIsSuperAdminSingleton(input.actor))) {
    throw new Error("FORBIDDEN_GRANT_ADMIN");
  }
  await withAdminTransaction(async (client) => {
    await client.query(LOCK_ACCESS_CHANGES);
    const { rows } = await client.query<{
      grant_id: string;
      permission_key: string;
      grantee_keycloak_user_id: string;
    }>(
      `UPDATE admin_permission_grant
       SET revoked_at = NOW()
       WHERE revoked_at IS NULL
         AND (grantee_keycloak_user_id, permission_key) IN (
           SELECT grantee_keycloak_user_id, permission_key FROM admin_permission_grant
           WHERE grant_id::text = $1 AND revoked_at IS NULL
         )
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
        grantId: input.grantId,
        revokedGrantIds: rows.map((r) => r.grant_id),
      },
      client,
    });
  });
}
