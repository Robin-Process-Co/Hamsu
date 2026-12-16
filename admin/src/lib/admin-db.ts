import { Pool, type PoolClient, type QueryResultRow } from "pg";

let pool: Pool | null = null;
let schemaReady: Promise<void> | null = null;

export function getAdminPool(): Pool {
  if (!pool) {
    const url = process.env.ADMIN_DB_URL;
    if (!url) {
      throw new Error("ADMIN_DB_URL is required");
    }
    pool = new Pool({ connectionString: url });
  }
  return pool;
}

export async function query<T extends QueryResultRow>(
  text: string,
  params?: unknown[],
): Promise<{ rows: T[]; rowCount: number }> {
  await ensureAdminSchema();
  const result = await getAdminPool().query<T>(text, params);
  return { rows: result.rows, rowCount: result.rowCount ?? 0 };
}

export async function withAdminTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  await ensureAdminSchema();
  const client = await getAdminPool().connect();
  try {
    await client.query("BEGIN");
    const value = await fn(client);
    await client.query("COMMIT");
    return value;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function ensureAdminSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      const p = getAdminPool();
      await p.query(`
        CREATE TABLE IF NOT EXISTS admin_panel_audit (
          panel_audit_id UUID PRIMARY KEY,
          timestamp TIMESTAMPTZ NOT NULL,
          admin_actor_id TEXT NOT NULL,
          action TEXT NOT NULL,
          target_resource_id TEXT NULL,
          ip_address TEXT NULL,
          status TEXT NOT NULL,
          detail JSONB NULL
        );
        CREATE INDEX IF NOT EXISTS admin_panel_audit_ts_idx ON admin_panel_audit (timestamp);
        CREATE INDEX IF NOT EXISTS admin_panel_audit_actor_idx ON admin_panel_audit (admin_actor_id, timestamp);

        CREATE TABLE IF NOT EXISTS admin_super_admin_singleton (
          singleton_key TEXT PRIMARY KEY CHECK (singleton_key = 'super_admin'),
          keycloak_user_id TEXT NOT NULL UNIQUE,
          username TEXT NOT NULL,
          password_changed_at TIMESTAMPTZ NULL,
          totp_verified_at TIMESTAMPTZ NULL,
          recovery_at TIMESTAMPTZ NULL,
          created_at TIMESTAMPTZ NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL
        );

        CREATE TABLE IF NOT EXISTS admin_auth_session (
          session_id UUID PRIMARY KEY,
          keycloak_user_id TEXT NOT NULL,
          state TEXT NOT NULL CHECK (state IN ('setup_password', 'setup_totp', 'active')),
          created_at TIMESTAMPTZ NOT NULL,
          last_activity_at TIMESTAMPTZ NOT NULL,
          absolute_expires_at TIMESTAMPTZ NOT NULL,
          revoked_at TIMESTAMPTZ NULL,
          pending_totp_secret_ciphertext TEXT NULL,
          refresh_token_ciphertext TEXT NULL,
          access_token_ciphertext TEXT NULL,
          username TEXT NULL
        );
        CREATE INDEX IF NOT EXISTS admin_auth_session_user_idx
          ON admin_auth_session (keycloak_user_id, revoked_at);

        -- Additive for existing Admin DBs created before operator-session username support (D-129/D-133).
        ALTER TABLE admin_auth_session ADD COLUMN IF NOT EXISTS username TEXT;

        CREATE TABLE IF NOT EXISTS admin_login_challenge (
          challenge_id UUID PRIMARY KEY,
          username TEXT NOT NULL,
          password_ciphertext TEXT NOT NULL,
          keycloak_user_id TEXT NULL,
          created_at TIMESTAMPTZ NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL,
          consumed_at TIMESTAMPTZ NULL
        );
        CREATE INDEX IF NOT EXISTS admin_login_challenge_expiry_idx
          ON admin_login_challenge (expires_at);

        -- Non-secret SMTP connection settings only (D-128). Passwords live in approved secret file.
        CREATE TABLE IF NOT EXISTS admin_smtp_settings (
          settings_key TEXT PRIMARY KEY CHECK (settings_key = 'default'),
          host TEXT NOT NULL,
          port INTEGER NOT NULL,
          username TEXT NOT NULL DEFAULT '',
          from_address TEXT NOT NULL DEFAULT '',
          updated_at TIMESTAMPTZ NOT NULL,
          updated_by TEXT NOT NULL
        );

        -- Explicit D-129 grants (and future catalog keys). Holding a grant ≠ right to grant onward.
        CREATE TABLE IF NOT EXISTS admin_permission_grant (
          grant_id UUID PRIMARY KEY,
          grantee_keycloak_user_id TEXT NOT NULL,
          permission_key TEXT NOT NULL,
          granted_by_keycloak_user_id TEXT NOT NULL,
          granted_at TIMESTAMPTZ NOT NULL,
          revoked_at TIMESTAMPTZ NULL
        );
        CREATE INDEX IF NOT EXISTS admin_permission_grant_active_idx
          ON admin_permission_grant (grantee_keycloak_user_id, permission_key)
          WHERE revoked_at IS NULL;

        -- Versioned verification provider / checklist / SLA settings (admin-panel.md §3).
        -- No general KYC bypass column — waiver of mandatory verification is not authorized.
        CREATE TABLE IF NOT EXISTS admin_verification_provider_settings (
          settings_key TEXT PRIMARY KEY CHECK (settings_key = 'default'),
          version INTEGER NOT NULL,
          provider_key TEXT NOT NULL,
          display_name TEXT NOT NULL,
          enabled_capabilities JSONB NOT NULL DEFAULT '[]'::jsonb,
          published_at TIMESTAMPTZ NULL,
          updated_at TIMESTAMPTZ NOT NULL,
          updated_by TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS admin_document_checklist_settings (
          settings_key TEXT PRIMARY KEY CHECK (settings_key = 'default'),
          version INTEGER NOT NULL,
          natural_person JSONB NOT NULL DEFAULT '[]'::jsonb,
          legal_entity JSONB NOT NULL DEFAULT '[]'::jsonb,
          foreign_docs JSONB NOT NULL DEFAULT '[]'::jsonb,
          published_at TIMESTAMPTZ NULL,
          updated_at TIMESTAMPTZ NOT NULL,
          updated_by TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS admin_verification_sla_settings (
          settings_key TEXT PRIMARY KEY CHECK (settings_key = 'default'),
          version INTEGER NOT NULL,
          duration_hours INTEGER NULL,
          clock_start_event TEXT NULL,
          published_at TIMESTAMPTZ NULL,
          updated_at TIMESTAMPTZ NOT NULL,
          updated_by TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS admin_verification_settings_version (
          version_id UUID PRIMARY KEY,
          settings_type TEXT NOT NULL CHECK (settings_type IN ('provider', 'checklist', 'sla')),
          version INTEGER NOT NULL,
          payload JSONB NOT NULL,
          published BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMPTZ NOT NULL,
          created_by TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS admin_verification_settings_version_type_idx
          ON admin_verification_settings_version (settings_type, version DESC);
      `);
    })().catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  await schemaReady;
}
