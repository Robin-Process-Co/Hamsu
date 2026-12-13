import { mkdir, readFile, rename, writeFile } from "fs/promises";
import { dirname } from "path";
import { query } from "./admin-db";
import { writeAdminAudit } from "./admin-audit";

export type SmtpPublicSettings = {
  host: string;
  port: number;
  user: string;
  from: string;
  passwordConfigured: boolean;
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
  const passwordConfigured = await passwordFileConfigured(secretPath());
  if (!row) {
    return {
      host: process.env.SMTP_HOST || "",
      port: Number(process.env.SMTP_PORT || 587),
      user: process.env.SMTP_USER || "",
      from: process.env.SMTP_FROM || "",
      passwordConfigured,
    };
  }
  return {
    host: row.host || "",
    port: Number(row.port) || 587,
    user: row.username || "",
    from: row.from_address || "",
    passwordConfigured,
  };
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

  if (replacePassword) {
    await writePasswordSecret(password);
  } else if (!(await passwordFileConfigured(secretPath())) && secretPath()) {
    // Allow non-secret updates when a password file already exists or env bring-up covers it.
  } else if (!secretPath() && replacePassword) {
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
  return {
    code: "SMTP_UPDATE_FAILED",
    message: "Unable to update SMTP settings",
    status: 500,
  };
}
