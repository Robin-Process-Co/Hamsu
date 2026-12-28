import { query } from "./admin-db";

/** Whose session it is. Stored with the session; a session that does not say so opens nothing. */
export type PrincipalKind = "super_admin" | "operator";

export type AdminPrincipal =
  | { kind: "super_admin"; username: string; passwordChangedAt: Date | null; totpVerifiedAt: Date | null }
  | { kind: "operator"; username: string; status: string };

/**
 * The person of the Admin panel behind a subject of the Admin identity provider, or null. A user
 * who exists only at the provider is nobody here. The database refuses an operator account for the
 * Super Admin's subject, so the order below decides nothing.
 */
export async function findPrincipal(keycloakUserId: string): Promise<AdminPrincipal | null> {
  const singleton = (await query<{ username: string; password_changed_at: Date | null; totp_verified_at: Date | null }>(
    `SELECT username, password_changed_at, totp_verified_at FROM admin_super_admin_singleton WHERE keycloak_user_id = $1`,
    [keycloakUserId],
  )).rows[0];
  if (singleton) {
    return { kind: "super_admin", username: singleton.username, passwordChangedAt: singleton.password_changed_at, totpVerifiedAt: singleton.totp_verified_at };
  }
  const operator = (await query<{ username: string; status: string }>(
    `SELECT username, status FROM admin_operator_account WHERE keycloak_user_id = $1`,
    [keycloakUserId],
  )).rows[0];
  return operator ? { kind: "operator", ...operator } : null;
}

/**
 * Why this principal may not sign in, or null. Setup of an operator's password and second factor
 * needs the provisioning client, which does not exist yet; until then only an active operator
 * enters. Nobody is let in as "the first Super Admin" once there is one.
 */
export async function signInRefusal(principal: AdminPrincipal | null): Promise<"OPERATOR_NOT_ACTIVE" | "UNKNOWN_ADMIN_PRINCIPAL" | null> {
  if (principal?.kind === "operator") return principal.status === "active" ? null : "OPERATOR_NOT_ACTIVE";
  if (principal) return null;
  const { rows } = await query(`SELECT 1 FROM admin_super_admin_singleton`);
  return rows[0] ? "UNKNOWN_ADMIN_PRINCIPAL" : null;
}
