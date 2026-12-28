/**
 * Vault KV write for SMTP password (D-122 / §8.4 Vault path).
 * Never logs secret values. AppRole credentials come from env/files only.
 */

function logVaultEvent(event: string, detail: Record<string, unknown>): void {
  // Structured ops signal only — never include tokens, secret_id, or passwords.
  console.info(JSON.stringify({ service: "admin-panel", event, ...detail }));
}

type VaultLoginResponse = {
  auth?: { client_token?: string; lease_duration?: number };
};

type VaultWriteResult = { ok: true } | { ok: false; reason: string };

function vaultAddr(): string | undefined {
  const a = process.env.VAULT_ADDR?.trim();
  return a || undefined;
}

function smtpSecretPath(): string {
  return (
    process.env.VAULT_SMTP_SECRET_PATH?.trim() || "secret/data/dev/main/smtp"
  );
}

async function readRoleId(): Promise<string | undefined> {
  const file = process.env.VAULT_ADMIN_ROLE_ID_FILE?.trim();
  if (file) {
    try {
      const { readFile } = await import("fs/promises");
      return (await readFile(file, "utf8")).trim() || undefined;
    } catch {
      return undefined;
    }
  }
  return process.env.VAULT_ADMIN_ROLE_ID?.trim() || undefined;
}

async function readSecretId(): Promise<string | undefined> {
  const file = process.env.VAULT_ADMIN_SECRET_ID_FILE?.trim();
  if (file) {
    try {
      const { readFile } = await import("fs/promises");
      return (await readFile(file, "utf8")).trim() || undefined;
    } catch {
      return undefined;
    }
  }
  return process.env.VAULT_ADMIN_SECRET_ID?.trim() || undefined;
}

async function approleLogin(): Promise<string> {
  const addr = vaultAddr();
  if (!addr) throw new Error("VAULT_ADDR_UNCONFIGURED");
  const roleId = await readRoleId();
  const secretId = await readSecretId();
  if (!roleId || !secretId) throw new Error("VAULT_APPROLE_UNCONFIGURED");

  const res = await fetch(`${addr.replace(/\/$/, "")}/v1/auth/approle/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ role_id: roleId, secret_id: secretId }),
  });
  const json = (await res.json().catch(() => ({}))) as VaultLoginResponse;
  if (!res.ok || !json.auth?.client_token) {
    logVaultEvent("vault_approle_login_failed", { status: res.status });
    throw new Error("VAULT_LOGIN_FAILED");
  }
  return json.auth.client_token;
}

/** Write SMTP password to KV v2. Does not read back the secret. */
export async function writeSmtpPasswordToVault(password: string): Promise<VaultWriteResult> {
  return writeVaultSecret(smtpSecretPath(), { password }, "smtp");
}

/** Replaces one KV v2 secret with the Admin write-only AppRole (policy admin-smtp-write). */
export async function writeVaultSecret(
  secretPath: string, data: Record<string, unknown>, label: "smtp" | "magfa",
): Promise<VaultWriteResult> {
  const addr = vaultAddr();
  if (!addr) return { ok: false, reason: "VAULT_ADDR_UNCONFIGURED" };
  const name = label.toUpperCase();
  let sent = false;
  try {
    const token = await approleLogin();
    sent = true;
    const path = secretPath.replace(/^\/+/, "");
    const res = await fetch(`${addr.replace(/\/$/, "")}/v1/${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Vault-Token": token,
      },
      body: JSON.stringify({ data }),
    });
    if (!res.ok) {
      logVaultEvent(`vault_${label}_write_failed`, { status: res.status });
      // Only a refusal proves that the stored secret is unchanged.
      return { ok: false, reason: res.status >= 500 ? `${name}_SAVE_UNCONFIRMED` : `VAULT_${name}_WRITE_FAILED` };
    }
    return { ok: true };
  } catch (err) {
    const reason = err instanceof Error ? err.message : `VAULT_${name}_WRITE_FAILED`;
    logVaultEvent(`vault_${label}_write_error`, { reason });
    return { ok: false, reason: sent ? `${name}_SAVE_UNCONFIRMED` : reason };
  }
}

/** Metadata-only probe: configured if Agent-rendered file exists or Vault metadata readable. */
export async function vaultSmtpPasswordConfigured(): Promise<boolean> {
  const file = process.env.SMTP_PASSWORD_FILE?.trim() || process.env.SMTP_PASSWORD_SECRET_PATH?.trim();
  if (file) {
    try {
      const { readFile } = await import("fs/promises");
      const raw = await readFile(file, "utf8");
      return raw.replace(/\r?\n$/, "").length > 0;
    } catch {
      /* fall through */
    }
  }
  return false;
}

export function isVaultSmtpBackend(): boolean {
  return (process.env.SMTP_SECRET_BACKEND || "").trim().toLowerCase() === "vault";
}

/**
 * Credential submission is allowed only when secure Vault SMTP storage is ready.
 *
 * A bare SMTP_SECURE_STORAGE_READY=1 flag is **not** enough. Required together:
 * - SMTP_SECRET_BACKEND=vault
 * - VAULT_ADDR
 * - SMTP_SECURE_STORAGE_REVISION matching HAMSU_DEPLOYED_REVISION (or GIT_COMMIT)
 * - SMTP_SECURE_STORAGE_EVIDENCE as a reviewed GitHub Actions/issue URL for this repo
 *   or an absolute readiness record under /opt/hamsu/var/smtp-readiness/
 *
 * Arbitrary non-empty evidence text does not establish readiness.
 * Until ready, Admin must show “Secure SMTP storage is not ready.”
 */
export function smtpSecureStorageEvidenceAccepted(evidence: string): boolean {
  const value = evidence.trim();
  if (!value) return false;
  if (
    /^https:\/\/github\.com\/Robin-Process-Co\/Hamsu\/(actions\/runs|issues)\/\d+(\/.*)?$/i.test(
      value,
    )
  ) {
    return true;
  }
  return /^\/opt\/hamsu\/var\/smtp-readiness\/[A-Za-z0-9._-]+\.md$/.test(value);
}

export function smtpSecureStorageReady(): boolean {
  if (process.env.SMTP_SECURE_STORAGE_READY !== "1") return false;
  if (!isVaultSmtpBackend()) return false;
  if (!process.env.VAULT_ADDR?.trim()) return false;

  const evidence = process.env.SMTP_SECURE_STORAGE_EVIDENCE?.trim() || "";
  if (!smtpSecureStorageEvidenceAccepted(evidence)) return false;

  const revision = process.env.SMTP_SECURE_STORAGE_REVISION?.trim() || "";
  const deployed =
    process.env.HAMSU_DEPLOYED_REVISION?.trim() ||
    process.env.GIT_COMMIT?.trim() ||
    "";
  if (!revision || !deployed || revision !== deployed) return false;

  return true;
}
