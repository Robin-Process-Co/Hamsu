import { mkdir, readFile, rename, writeFile } from "fs/promises";
import { dirname } from "path";
import nodemailer from "nodemailer";
import { query } from "./admin-db";
import { writeAdminAudit } from "./admin-audit";
import {
  isVaultSmtpBackend,
  smtpSecureStorageReady,
  vaultSmtpPasswordConfigured,
  writeSmtpPasswordToVault,
} from "./vault-smtp";

export type SmtpPublicSettings = {
  host: string;
  port: number;
  user: string;
  from: string;
  passwordConfigured: boolean;
  /** When false, Admin must not accept credential submission. */
  secureStorageReady: boolean;
  secureStorageMessage?: string;
};

export type SmtpUpdateInput = {
  host: string;
  port: number;
  user: string;
  from: string;
  /** Write-only. Empty/omitted leaves the stored secret unchanged. */
  password?: string;
};

function secretPath(): string | undefined {
  const p = process.env.SMTP_PASSWORD_SECRET_PATH?.trim();
  return p || undefined;
}

function settingsPath(): string | undefined {
  const p = process.env.SMTP_SETTINGS_PATH?.trim();
  return p || undefined;
}

async function passwordFileConfigured(path: string | undefined): Promise<boolean> {
  if (!path) return false;
  try {
    const raw = await readFile(path, "utf8");
    return raw.replace(/\r?\n$/, "").length > 0;
  } catch {
    return false;
  }
}

/**
 * Atomic write of SMTP password into the approved secret-file path (architecture §8.4).
 * Never returns or logs the value.
 */
async function writePasswordSecret(password: string): Promise<void> {
  const path = secretPath();
  if (!path) {
    throw new Error("SMTP_PASSWORD_SECRET_PATH_UNCONFIGURED");
  }
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tmp, password, { encoding: "utf8", mode: 0o600 });
  await rename(tmp, path);
}

/** Publish non-secret settings for identity-service overlay (no password). */
async function publishSettingsOverlay(settings: {
  host: string;
  port: number;
  user: string;
  from: string;
}): Promise<void> {
  const path = settingsPath();
  if (!path) return;
  await mkdir(dirname(path), { recursive: true });
  const body = JSON.stringify({
    host: settings.host,
    port: settings.port,
    user: settings.user,
    from: settings.from,
  });
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tmp, body, { encoding: "utf8", mode: 0o640 });
  await rename(tmp, path);
}

function storageFlags(passwordConfigured: boolean): Pick<
  SmtpPublicSettings,
  "secureStorageReady" | "secureStorageMessage"
> {
  const ready = smtpSecureStorageReady();
  if (ready) {
    return { secureStorageReady: true };
  }
  return {
    secureStorageReady: false,
    secureStorageMessage: "Secure SMTP storage is not ready.",
    // passwordConfigured still reported for operators; credential writes remain blocked.
  };
}

export async function getSmtpPublicSettings(): Promise<SmtpPublicSettings> {
  const { rows } = await query<{
    host: string;
    port: number;
    username: string;
    from_address: string;
  }>(
    `SELECT host, port, username, from_address
     FROM admin_smtp_settings WHERE settings_key = 'default'`,
  );
  const row = rows[0];
  const passwordConfigured = isVaultSmtpBackend()
    ? await vaultSmtpPasswordConfigured()
    : await passwordFileConfigured(secretPath());
  const base = !row
    ? {
        host: process.env.SMTP_HOST || "",
        port: Number(process.env.SMTP_PORT || 587),
        user: process.env.SMTP_USER || "",
        from: process.env.SMTP_FROM || "",
        passwordConfigured,
      }
    : {
        host: row.host || "",
        port: Number(row.port) || 587,
        user: row.username || "",
        from: row.from_address || "",
        passwordConfigured,
      };
  return { ...base, ...storageFlags(passwordConfigured) };
}

export async function updateSmtpSettings(input: {
  actorId: string;
  ipAddress?: string | null;
  update: SmtpUpdateInput;
}): Promise<SmtpPublicSettings> {
  const host = input.update.host.trim();
  const user = input.update.user.trim();
  const from = input.update.from.trim();
  const port = Number(input.update.port);
  if (!host) {
    throw new Error("SMTP_HOST_REQUIRED");
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("SMTP_PORT_INVALID");
  }

  const password =
    typeof input.update.password === "string" ? input.update.password : "";
  const replacePassword = password.length > 0;

  if (replacePassword && !smtpSecureStorageReady()) {
    throw new Error("SMTP_SECURE_STORAGE_NOT_READY");
  }

  if (replacePassword) {
    if (isVaultSmtpBackend()) {
      const result = await writeSmtpPasswordToVault(password);
      if (!result.ok) {
        throw new Error(result.reason);
      }
    } else {
      await writePasswordSecret(password);
    }
  } else if (!(await passwordFileConfigured(secretPath())) && secretPath()) {
    // Allow non-secret updates when a password file already exists or env bring-up covers it.
  } else if (!isVaultSmtpBackend() && !secretPath() && replacePassword) {
    throw new Error("SMTP_PASSWORD_SECRET_PATH_UNCONFIGURED");
  }

  await query(
    `INSERT INTO admin_smtp_settings (
       settings_key, host, port, username, from_address, updated_at, updated_by
     ) VALUES ('default', $1, $2, $3, $4, NOW(), $5)
     ON CONFLICT (settings_key) DO UPDATE SET
       host = EXCLUDED.host,
       port = EXCLUDED.port,
       username = EXCLUDED.username,
       from_address = EXCLUDED.from_address,
       updated_at = NOW(),
       updated_by = EXCLUDED.updated_by`,
    [host, port, user, from, input.actorId],
  );

  await publishSettingsOverlay({ host, port, user, from });

  await writeAdminAudit({
    adminActorId: input.actorId,
    action: "admin.smtp.update",
    status: "success",
    targetResourceId: "smtp:default",
    ipAddress: input.ipAddress,
    detail: {
      host,
      port,
      user,
      from,
      // Key must not match audit redaction /password|secret|.../i (value is boolean only).
      authMaterialUpdated: replacePassword,
    },
  });

  return getSmtpPublicSettings();
}

async function readPasswordForTransport(): Promise<string | undefined> {
  // Prefer Agent-rendered Vault file (same delivery path as identity-service).
  const vaultFile =
    process.env.SMTP_PASSWORD_FILE?.trim() ||
    process.env.SMTP_PASSWORD_SECRET_PATH?.trim();
  if (vaultFile) {
    try {
      const raw = await readFile(vaultFile, "utf8");
      const value = raw.replace(/\r?\n$/, "");
      if (value.length) return value;
    } catch {
      /* fall through */
    }
  }
  if (isVaultSmtpBackend()) {
    // Vault mode never falls back to SMTP_PASSWORD env.
    return undefined;
  }
  const envPassword = process.env.SMTP_PASSWORD?.trim();
  return envPassword || undefined;
}

/**
 * Send a controlled test email using saved non-secret settings + approved secret file.
 * Acceptance = SMTP transport accepted the message (not inbox confirmation).
 * Never logs password, message body beyond a fixed subject, or recipient secrets beyond the address.
 */
export async function sendSmtpTestEmail(input: {
  actorId: string;
  ipAddress?: string | null;
  to: string;
}): Promise<{ accepted: true } | { accepted: false; reason: string }> {
  const to = input.to.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    return { accepted: false, reason: "SMTP_TEST_RECIPIENT_INVALID" };
  }
  if (!smtpSecureStorageReady()) {
    return { accepted: false, reason: "SMTP_SECURE_STORAGE_NOT_READY" };
  }

  const settings = await getSmtpPublicSettings();
  if (!settings.host) {
    return { accepted: false, reason: "SMTP_HOST_REQUIRED" };
  }
  const password = await readPasswordForTransport();
  if (settings.user && !password) {
    return { accepted: false, reason: "SMTP_PASSWORD_UNAVAILABLE" };
  }

  try {
    const transporter = nodemailer.createTransport({
      host: settings.host,
      port: settings.port,
      // Match identity-service mail.ts: STARTTLS path (secure false). Port 465
      // providers may require a future Decision to expand the TLS catalog.
      secure: false,
      auth: settings.user
        ? {
            user: settings.user,
            pass: password,
          }
        : undefined,
    });
    await transporter.sendMail({
      from: settings.from || settings.user || "noreply@hamsu.local",
      to,
      subject: "Hamsu Admin SMTP test",
      text: "Controlled Admin Panel SMTP test message. Delivery acceptance is not inbox confirmation.",
    });
    await writeAdminAudit({
      adminActorId: input.actorId,
      action: "admin.smtp.test",
      status: "success",
      targetResourceId: "smtp:default",
      ipAddress: input.ipAddress,
      detail: {
        toDomain: to.includes("@") ? to.split("@")[1] : "unknown",
        host: settings.host,
        port: settings.port,
      },
    });
    return { accepted: true };
  } catch {
    await writeAdminAudit({
      adminActorId: input.actorId,
      action: "admin.smtp.test",
      status: "failure",
      targetResourceId: "smtp:default",
      ipAddress: input.ipAddress,
      detail: { reason: "SMTP_TEST_SEND_FAILED" },
    });
    return { accepted: false, reason: "SMTP_TEST_SEND_FAILED" };
  }
}

/** Redact accidental secret fields from API error payloads. */
export function publicSmtpError(err: unknown): {
  code: string;
  message: string;
  status: number;
} {
  const code = err instanceof Error ? err.message : "SMTP_UPDATE_FAILED";
  if (code === "SMTP_HOST_REQUIRED") {
    return { code, message: "SMTP host is required", status: 400 };
  }
  if (code === "SMTP_PORT_INVALID") {
    return { code, message: "SMTP port must be an integer from 1 to 65535", status: 400 };
  }
  if (code === "SMTP_PASSWORD_SECRET_PATH_UNCONFIGURED") {
    return {
      code,
      message:
        "Approved SMTP secret path is not configured; cannot replace credentials",
      status: 503,
    };
  }
  if (code === "SMTP_SECURE_STORAGE_NOT_READY") {
    return {
      code,
      message: "Secure SMTP storage is not ready.",
      status: 503,
    };
  }
  if (code === "SMTP_TEST_RECIPIENT_INVALID") {
    return { code, message: "A valid test recipient email is required", status: 400 };
  }
  if (code === "SMTP_PASSWORD_UNAVAILABLE") {
    return {
      code,
      message: "SMTP password is not available from secure storage for the test send.",
      status: 503,
    };
  }
  if (code === "SMTP_TEST_SEND_FAILED") {
    return {
      code,
      message: "SMTP test send failed. Acceptance is not confirmed.",
      status: 502,
    };
  }
  if (
    code === "VAULT_ADDR_UNCONFIGURED" ||
    code === "VAULT_APPROLE_UNCONFIGURED" ||
    code === "VAULT_LOGIN_FAILED" ||
    code === "VAULT_SMTP_WRITE_FAILED"
  ) {
    return {
      code,
      message: "Secure SMTP storage is unavailable; credential was not stored.",
      status: 503,
    };
  }
  return {
    code: "SMTP_UPDATE_FAILED",
    message: "Unable to update SMTP settings",
    status: 500,
  };
}
