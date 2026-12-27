import { randomUUID } from "crypto";
import { query, withAdminTransaction } from "./admin-db";
import { writeAdminAudit } from "./admin-audit";
import type { AdminSession } from "./admin-auth-service";
import { PERMISSION_REGISTRY, type PermissionDefinition } from "./permission-registry";

export * from "./permission-registry";

/**
 * Keys that may be explicitly granted via the permission-management page.
 * Holding a grantable key does not authorize administering grants.
 */
export const GRANTABLE_PERMISSION_KEYS: readonly string[] =
  PERMISSION_REGISTRY.filter((p) => p.state === "active" && p.grantPage).map((p) => p.key);

/**
 * What a stored or requested key can be. The first four come from the registry.
 * - `delegable`: active; held by the Super Admin and through an explicit grant.
 * - `restricted`: active; held by the Super Admin only.
 * - `awaiting`: approved name whose function is not released. Never effective.
 * - `disabled`: closed for everybody by an owner decision. Never effective.
 * - `proposed`: named in a proposal, not approved. Never effective.
 * - `reserved`: role titles and wildcard forms. Never a permission.
 * - `unresolved`: capability boundaries whose key is not approved. Never effective.
 * - `unknown`: anything else, including malformed or misspelled stored values.
 * A database row written by other means than the grant service is not an authorized grant.
 */
export type PermissionCategory =
  | "delegable" | "restricted" | "awaiting" | "disabled" | "proposed" | "reserved" | "unresolved" | "unknown";

const registered = (state: PermissionDefinition["state"], holder?: PermissionDefinition["holder"]): readonly string[] =>
  PERMISSION_REGISTRY.filter((p) => p.state === state && (!holder || p.holder === holder)).map((p) => p.key);

/** Delegable keys that have no grant and revoke interface yet. An open item, not a restriction. */
export const DELEGABLE_WITHOUT_GRANT_INTERFACE: readonly string[] =
  registered("active", "delegable").filter((key) => !GRANTABLE_PERMISSION_KEYS.includes(key));

export type PermissionCatalog = {
  readonly delegable: readonly string[];
  readonly restricted: readonly string[];
  /** Delegable keys that the permissions page can grant and revoke. */
  readonly grantInterface: readonly string[];
  readonly awaiting: readonly string[];
  readonly disabled: readonly string[];
  readonly proposed: readonly string[];
  readonly reserved: readonly string[];
  readonly unresolved: readonly string[];
};

/** The Admin runtime catalog (`Docs/rbac.md` §15; TASK 13F effective-permission validation). */
export const PERMISSION_CATALOG: PermissionCatalog = {
  delegable: registered("active", "delegable"),
  restricted: registered("active", "super_admin"),
  grantInterface: GRANTABLE_PERMISSION_KEYS,
  awaiting: registered("awaiting"),
  disabled: registered("disabled"),
  proposed: [],
  // "Role title alone is never treated as a grant" (admin-permission-gate.ts).
  reserved: ["super_admin", "admin"],
  // Named in earlier material and approved by no decision. Listed so that a stored row is recognised and refused.
  unresolved: ["competition:view"],
};

const KEY_SHAPE = /^[a-z][a-z_]*(?::[a-z][a-z_]*)+$/;

export function classifyPermission(key: unknown, catalog: PermissionCatalog = PERMISSION_CATALOG): PermissionCategory {
  if (typeof key !== "string") return "unknown";
  if (key.includes("*") || catalog.reserved.includes(key)) return "reserved";
  if (!KEY_SHAPE.test(key)) return "unknown";
  if (catalog.unresolved.includes(key)) return "unresolved";
  if (catalog.proposed.includes(key)) return "proposed";
  if (catalog.disabled.includes(key)) return "disabled";
  if (catalog.awaiting.includes(key)) return "awaiting";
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
 * - the singleton Super Admin holds every active registered key without a grant (D-189). The set is computed
 *   from the registry and is no wildcard. It opens no exception to MFA, to a service's own rules on who may
 *   approve whose work, or to a switched-off function;
 * - an active explicit grant counts only when its key is `delegable`. Restricted keys (D-078) never count
 *   through a row; proposed, reserved, unresolved and unknown keys never count at all,
 *   and neither do awaiting and disabled ones.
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
    for (const key of [...catalog.delegable, ...catalog.restricted]) {
      if (isApprovedPermission(key, catalog)) granted.add(key);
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
 * The singleton Super Admin holds every active registered key; anyone else needs an active
 * explicit grant row per key. Holding a capability alone does not authorize onward delegation.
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

/** Permission administration (grant/revoke) is super_admin only — not implied by view keys. */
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
