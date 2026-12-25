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

/** Renewals at the identity provider that may run at the same time in this process. */
export const RENEWAL_CONNECTIONS = 4;
const RENEWAL_WAIT_MS = 10_000;
let renewalPool: Pool | null = null;

/**
 * Runs `fn` while no other process or request renews the same session. The wait for the identity
 * provider happens inside, so it has connections of its own: a silent provider cannot use up those
 * of the panel. The lock is not the session row, so reading and ending the session never wait.
 */
export async function withRenewalLock<T>(sessionId: string, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  await ensureAdminSchema();
  renewalPool ??= new Pool({
    connectionString: process.env.ADMIN_DB_URL,
    max: RENEWAL_CONNECTIONS,
    connectionTimeoutMillis: RENEWAL_WAIT_MS,
    allowExitOnIdle: true,
  });
  if (renewalPool.listenerCount("error") === 0) renewalPool.on("error", () => undefined);
  const client = await renewalPool.connect();
  // The connection may break while the identity provider is awaited; the next statement reports it.
  const broken = () => undefined;
  client.on("error", broken);
  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL lock_timeout = ${RENEWAL_WAIT_MS}`);
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`admin_session_renewal:${sessionId}`]);
    const value = await fn(client);
    await client.query("COMMIT");
    return value;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.off("error", broken);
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

        -- Latest Finnotech token check per scope and credential version (D-139 readiness).
        -- Holds outcomes only; never a token, secret or caller national ID.
        CREATE TABLE IF NOT EXISTS admin_finnotech_service_check (
          scope TEXT NOT NULL,
          credential_version INTEGER NOT NULL,
          environment TEXT NOT NULL CHECK (environment IN ('sandbox', 'production')),
          credential_check TEXT NOT NULL CHECK (credential_check IN ('succeeded', 'failed')),
          scope_entitled TEXT NOT NULL CHECK (scope_entitled IN ('yes', 'no', 'unknown')),
          reason TEXT NULL,
          checked_at TIMESTAMPTZ NOT NULL,
          checked_by TEXT NOT NULL,
          PRIMARY KEY (scope, credential_version, environment)
        );

        -- Configuration drafts and approvals (data-models.md §1.1, §1.2; Decisions D-057, D-153).
        -- Published values never live here: they exist only in config-service.
        CREATE TABLE IF NOT EXISTS admin_config_draft (
          draft_id UUID PRIMARY KEY,
          setting_key TEXT NOT NULL,
          draft_payload JSONB NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('draft', 'pending_approval', 'approved', 'rejected', 'published', 'superseded', 'withdrawn')),
          created_by_admin_actor_id TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL,
          published_config_version_id UUID NULL,
          revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
          author_ids JSONB NOT NULL,
          base_version_no BIGINT NOT NULL CHECK (base_version_no >= 0),
          publication_id UUID NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS admin_config_draft_open_idx
          ON admin_config_draft (setting_key)
          WHERE status IN ('draft', 'pending_approval', 'approved', 'rejected');
        CREATE INDEX IF NOT EXISTS admin_config_draft_updated_idx ON admin_config_draft (updated_at DESC);

        CREATE TABLE IF NOT EXISTS admin_config_approval (
          approval_id UUID PRIMARY KEY,
          draft_id UUID NOT NULL REFERENCES admin_config_draft (draft_id),
          approver_admin_actor_id TEXT NOT NULL,
          decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected')),
          justification TEXT NULL,
          decided_at TIMESTAMPTZ NOT NULL,
          draft_revision INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS admin_config_approval_draft_idx ON admin_config_approval (draft_id, decided_at DESC);
        -- Decision D-160: every action on a draft, written in the transaction that performs it.
        CREATE TABLE IF NOT EXISTS admin_config_draft_event (
          event_id UUID PRIMARY KEY,
          draft_id UUID NOT NULL REFERENCES admin_config_draft (draft_id),
          draft_revision INT NOT NULL,
          action TEXT NOT NULL,
          admin_actor_id TEXT NOT NULL,
          occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
          value JSONB NULL,
          previous_value JSONB NULL,
          note TEXT NULL
        );
        CREATE INDEX IF NOT EXISTS admin_config_draft_event_draft_idx ON admin_config_draft_event (draft_id, occurred_at);
        CREATE OR REPLACE FUNCTION admin_config_draft_event_append_only() RETURNS trigger LANGUAGE plpgsql AS $f$
        BEGIN
          RAISE EXCEPTION 'admin_config_draft_event is append-only';
        END $f$;
        DROP TRIGGER IF EXISTS admin_config_draft_event_append_only_trg ON admin_config_draft_event;
        CREATE TRIGGER admin_config_draft_event_append_only_trg
          BEFORE UPDATE OR DELETE ON admin_config_draft_event
          FOR EACH ROW EXECUTE FUNCTION admin_config_draft_event_append_only();
      `);
    })().catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  await schemaReady;
}
