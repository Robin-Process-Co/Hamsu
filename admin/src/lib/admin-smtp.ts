import { randomUUID } from "crypto";
import { mkdir, readFile, rename, writeFile } from "fs/promises";
import { dirname } from "path";
import nodemailer from "nodemailer";
import { query } from "./admin-db";
import { reportLostRecord, writeAdminAudit } from "./admin-audit";
import { PANEL_OUTCOME_UNKNOWN } from "./panel-write";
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

  try {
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
    }).catch(reportLostRecord("admin.smtp.update"));

    return await getSmtpPublicSettings();
  } catch (err) {
    // Part of the change, such as a new password, may already be stored.
    console.error(JSON.stringify({ level: "error", service: "admin-panel", event: "smtp_save_unconfirmed", reason: (err as { code?: string }).code ?? "unknown" }));
    throw new Error("SMTP_SAVE_UNCONFIRMED");
  }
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

export type SmtpTestResult =
  | { accepted: true; referenceId: string }
  | { accepted: false; reason: string; referenceId: string };

/**
 * Map transport failures to safe reason codes (no provider raw text, no secrets).
 */
export function classifySmtpTransportFailure(err: unknown): string {
  const e = err as {
    code?: string;
    responseCode?: number;
    message?: string;
  };
  const code = String(e?.code || "").toUpperCase();
  const responseCode = Number(e?.responseCode || 0);
  const msg = String(e?.message || "").toLowerCase();

  if (code === "ETLS") return "SMTP_TLS_REQUIRED";
  if (
    code === "EAUTH" ||
    responseCode === 535 ||
    responseCode === 534 ||
    responseCode === 530 ||
    /authentication|invalid login|auth failed|credentials/.test(msg)
  ) {
    return "SMTP_AUTH_FAILED";
  }
  if (
    code === "ETIMEDOUT" ||
    code === "ESOCKETTIMEDOUT" ||
    code === "ETIME" ||
    /timed out|timeout/.test(msg)
  ) {
    return "SMTP_TIMEOUT";
  }
  // A connection that broke after it was open may have carried the message.
  if (/closed|reset|hang up/.test(msg) || code === "ECONNRESET" || code === "EPIPE" || /epipe/.test(msg)) return "SMTP_TIMEOUT";
  if (
    code === "ECONNECTION" ||
    code === "ECONNREFUSED" ||
    code === "ENOTFOUND" ||
    code === "EDNS" ||
    code === "EHOSTUNREACH" ||
    code === "ENETUNREACH" ||
    /getaddrinfo|connect econnrefused|connection/.test(msg)
  ) {
    return "SMTP_CONNECTION_FAILED";
  }
  return "SMTP_TEST_SEND_FAILED";
}

function newSmtpTestReferenceId(): string {
  return `smtp-test-${randomUUID().replace(/-/g, "").slice(0, 12)}`;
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
}): Promise<SmtpTestResult> {
  const referenceId = newSmtpTestReferenceId();
  const to = input.to.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    return {
      accepted: false,
      reason: "SMTP_TEST_RECIPIENT_INVALID",
      referenceId,
    };
  }
  if (!smtpSecureStorageReady()) {
    return {
      accepted: false,
      reason: "SMTP_SECURE_STORAGE_NOT_READY",
      referenceId,
    };
  }

  const settings = await getSmtpPublicSettings();
  if (!settings.host) {
    return { accepted: false, reason: "SMTP_HOST_REQUIRED", referenceId };
  }
  const password = await readPasswordForTransport();
  if (settings.user && !password) {
    return {
      accepted: false,
      reason: "SMTP_PASSWORD_UNAVAILABLE",
      referenceId,
    };
  }

  try {
    const transporter = nodemailer.createTransport({
      host: settings.host,
      port: settings.port,
      // Match identity-service mail.ts: STARTTLS path (secure false). Port 465
      // providers may require a future Decision to expand the TLS catalog.
      secure: false,
      // The password goes only over TLS: a server that offers no STARTTLS is refused.
      requireTLS: Boolean(settings.user),
      connectionTimeout: 20_000,
      greetingTimeout: 20_000,
      socketTimeout: 30_000,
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
      headers: {
        "X-Hamsu-Smtp-Test-Id": referenceId,
      },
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
        referenceId,
      },
    }).catch(reportLostRecord("admin.smtp.test"));
    return { accepted: true, referenceId };
  } catch (err) {
    const reason = classifySmtpTransportFailure(err);
    await writeAdminAudit({
      adminActorId: input.actorId,
      action: "admin.smtp.test",
      status: "failure",
      targetResourceId: "smtp:default",
      ipAddress: input.ipAddress,
      detail: { reason, referenceId },
    }).catch(reportLostRecord("admin.smtp.test"));
    return { accepted: false, reason, referenceId };
  }
}

/** Redact accidental secret fields from API error payloads (Persian operator UI). */
export function publicSmtpError(err: unknown): {
  code: string;
  message: string;
  status: number;
} {
  const code = err instanceof Error ? err.message : "SMTP_UPDATE_FAILED";
  if (code === "SMTP_HOST_REQUIRED") {
    return { code, message: "میزبان SMTP الزامی است.", status: 400 };
  }
  if (code === "SMTP_PORT_INVALID") {
    return {
      code,
      message: "درگاه SMTP باید عدد صحیح بین ۱ تا ۶۵۵۳۵ باشد.",
      status: 400,
    };
  }
  if (code === "SMTP_PASSWORD_SECRET_PATH_UNCONFIGURED") {
    return {
      code,
      message: "مسیر تأییدشدهٔ رمز SMTP پیکربندی نشده است؛ جایگزینی رمز ممکن نیست.",
      status: 503,
    };
  }
  if (code === "SMTP_SECURE_STORAGE_NOT_READY") {
    return {
      code,
      message: "ذخیره‌سازی امن SMTP آماده نیست.",
      status: 503,
    };
  }
  if (code === "SMTP_TEST_RECIPIENT_INVALID") {
    return {
      code,
      message: "آدرس گیرندهٔ آزمایشی معتبر الزامی است.",
      status: 400,
    };
  }
  if (code === "SMTP_PASSWORD_UNAVAILABLE") {
    return {
      code,
      message:
        "رمز SMTP از ذخیره‌سازی امن در دسترس نیست. وضعیت Vault/Agent و فایل رمز را بررسی کنید.",
      status: 503,
    };
  }
  if (code === "SMTP_TLS_REQUIRED") {
    return {
      code,
      message: "سرور ایمیل اتصال رمزنگاری‌شده (STARTTLS) نداد؛ رمز فرستاده نشد.",
      status: 502,
    };
  }
  if (code === "SMTP_AUTH_FAILED") {
    return {
      code,
      message:
        "احراز هویت SMTP پذیرفته نشد. نام کاربری یا رمز ذخیره‌شده را بررسی کنید (رمز در رابط نمایش داده نمی‌شود).",
      status: 502,
    };
  }
  if (code === "SMTP_CONNECTION_FAILED") {
    return {
      code,
      message:
        "اتصال به میزبان SMTP برقرار نشد. میزبان، درگاه و دسترسی شبکهٔ سرور را بررسی کنید.",
      status: 502,
    };
  }
  if (code === "SMTP_TIMEOUT") {
    return {
      code,
      message:
        "پاسخ قطعی سرور SMTP نرسید و ممکن است پیام آزمایشی ارسال شده باشد. پیش از تکرار، صندوق گیرنده و دسترسی به میزبان را بررسی کنید.",
      status: 504,
    };
  }
  if (code === "SMTP_TEST_SEND_FAILED") {
    return {
      code,
      message:
        "ارسال آزمایشی SMTP ناموفق بود. پذیرش حمل‌ونقل تأیید نشد. با شناسهٔ مرجع پیگیری کنید.",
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
      message: "ذخیره‌سازی امن SMTP در دسترس نیست؛ رمز ذخیره نشد.",
      status: 503,
    };
  }
  return {
    code: "SMTP_SAVE_UNCONFIRMED",
    message: PANEL_OUTCOME_UNKNOWN,
    status: 500,
  };
}
