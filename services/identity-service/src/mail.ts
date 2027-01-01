import { readFileSync } from "fs";
import nodemailer from "nodemailer";
import { logInfo } from "@hamsu/shared";

type SmtpResolved = {
  host: string | undefined;
  port: number;
  user: string | undefined;
  from: string;
  password: string | undefined;
};

function readTrimmedFile(path: string | undefined): string | undefined {
  if (!path) return undefined;
  try {
    const raw = readFileSync(path, "utf8").replace(/\r?\n$/, "");
    return raw.length ? raw : undefined;
  } catch {
    return undefined;
  }
}

type SettingsOverlay = {
  host?: string;
  port?: number;
  user?: string;
  from?: string;
};

function readSettingsOverlay(): SettingsOverlay {
  const path = process.env.SMTP_SETTINGS_PATH;
  if (!path) return {};
  try {
    const raw = readFileSync(path, "utf8");
    const parsed = JSON.parse(raw) as SettingsOverlay;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Resolve SMTP transport from approved secret store (D-122 / §8.4).
 * Vault-backed path (`SMTP_SECRET_BACKEND=vault`): password from SMTP_PASSWORD_FILE only
 * (Vault Agent template). Legacy SMTP_PASSWORD env fallback is **disabled**.
 * File/bring-up path: prefers SMTP_PASSWORD_FILE, then SMTP_PASSWORD for non-Vault stacks.
 * Never log resolved secrets.
 */
export function resolveSmtpTransportConfig(): SmtpResolved {
  const overlay = readSettingsOverlay();
  const hostRaw =
    typeof overlay.host === "string" && overlay.host.trim()
      ? overlay.host.trim()
      : process.env.SMTP_HOST;
  const port = Number(overlay.port ?? process.env.SMTP_PORT ?? 587);
  const userRaw =
    typeof overlay.user === "string" ? overlay.user : process.env.SMTP_USER;
  const user = userRaw?.trim() ? userRaw.trim() : undefined;
  const fromRaw =
    typeof overlay.from === "string" && overlay.from.trim()
      ? overlay.from.trim()
      : process.env.SMTP_FROM;
  const vaultBacked =
    (process.env.SMTP_SECRET_BACKEND || "").trim().toLowerCase() === "vault";
  const filePassword = readTrimmedFile(process.env.SMTP_PASSWORD_FILE);
  const password = vaultBacked
    ? filePassword
    : filePassword ?? (process.env.SMTP_PASSWORD || undefined);
  return {
    host: hostRaw?.trim() || undefined,
    port: Number.isFinite(port) ? port : 587,
    user,
    from: fromRaw?.trim() || "noreply@hamsu.local",
    password,
  };
}

/** Whether a mail server is set at all. It says nothing about the server's answer. */
export const mailConfigured = (): boolean => Boolean(resolveSmtpTransportConfig().host);

/**
 * How long the mail server may stay silent. Someone waits for the answer, and a registration holds a
 * database connection meanwhile; without limits of its own the library waits for minutes.
 */
const SMTP_TIMEOUTS = { dnsTimeout: 10_000, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 };

function createTransport(cfg: SmtpResolved) {
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: false,
    // The password goes only over TLS: a relay that offers no STARTTLS is refused.
    requireTLS: Boolean(cfg.user),
    ...SMTP_TIMEOUTS,
    auth: cfg.user
      ? {
          user: cfg.user,
          pass: cfg.password,
        }
      : undefined,
  });
}

export type OtpEmailSendResult =
  | { delivered: true; reason?: undefined; error?: undefined }
  | { delivered: false; reason: "smtp_unconfigured" | "smtp_send_failed"; error?: unknown };

/**
 * SMTP delivery for OTP/purpose emails (D-122).
 * Never logs passwords, OTPs, tokens, or full message bodies (user-registration-authentication.md).
 * `delivered: true` means the SMTP transport accepted the message — not inbox confirmation or email verification.
 */
export async function sendOtpEmail(
  to: string,
  purpose: string,
  code: string,
): Promise<OtpEmailSendResult> {
  const cfg = resolveSmtpTransportConfig();
  if (!cfg.host) {
    if (process.env.NODE_ENV !== "production") {
      logInfo("identity-service", "smtp_unconfigured_dev_otp", {
        purpose,
        toDomain: to.includes("@") ? to.split("@")[1] : "unknown",
        // OTP code intentionally omitted from logs
      });
    }
    return { delivered: false, reason: "smtp_unconfigured" };
  }

  try {
    const transporter = createTransport(cfg);
    await transporter.sendMail({
      from: cfg.from,
      to,
      subject: `Hamsu ${purpose}`,
      text: `Your verification code is ${code}. It is valid for a short time. Do not share it.`,
      html: `<p>Your verification code: <strong>${code}</strong></p><p>Do not share this code.</p>`,
    });
    logInfo("identity-service", "otp_email_accepted_by_smtp", { purpose });
    return { delivered: true };
  } catch (err) {
    logInfo("identity-service", "otp_email_smtp_send_failed", {
      purpose,
      // Controlled reason only — never log err.message (may contain secrets).
      reason: "smtp_send_failed",
    });
    return { delivered: false, reason: "smtp_send_failed", error: err };
  }
}

/**
 * §7.2 password-reset link email. Never logs the token or full URL query.
 */
export async function sendPasswordResetLinkEmail(to: string, resetPathWithToken: string) {
  const cfg = resolveSmtpTransportConfig();
  const purpose = "password_reset_link";
  if (!cfg.host) {
    if (process.env.NODE_ENV !== "production") {
      logInfo("identity-service", "smtp_unconfigured_dev_reset_link", {
        purpose,
        toDomain: to.includes("@") ? to.split("@")[1] : "unknown",
      });
    }
    return { delivered: false as const, reason: "smtp_unconfigured" };
  }

  try {
    const transporter = createTransport(cfg);
    await transporter.sendMail({
      from: cfg.from,
      to,
      subject: "Hamsu password reset",
      text: `Open this single-use link to set a new password (expires in 15 minutes):\n${resetPathWithToken}\n\nIf you did not request this, ignore this message.`,
      html: `<p>Open this single-use link to set a new password (expires in 15 minutes):</p><p><a href="${resetPathWithToken}">Reset password</a></p><p>If you did not request this, ignore this message.</p>`,
    });
    logInfo("identity-service", "password_reset_link_accepted_by_smtp", { purpose });
    return { delivered: true as const };
  } catch {
    logInfo("identity-service", "password_reset_link_smtp_send_failed", { purpose });
    return { delivered: false as const };
  }
}

/**
 * §7.2 / §14.2 notice after a successful password reset.
 * The message must not contain the new password, the reset token, or the reset link.
 */
export async function sendPasswordChangedEmail(to: string): Promise<{ delivered: boolean }> {
  const cfg = resolveSmtpTransportConfig();
  const purpose = "password_changed";
  if (!cfg.host) {
    if (process.env.NODE_ENV !== "production") {
      logInfo("identity-service", "smtp_unconfigured_dev_password_changed", {
        purpose,
        toDomain: to.includes("@") ? to.split("@")[1] : "unknown",
      });
    }
    return { delivered: false };
  }
  try {
    const transporter = createTransport(cfg);
    await transporter.sendMail({
      from: cfg.from,
      to,
      subject: "Hamsu password changed",
      text: "The password for your Hamsu account was changed. If you did not do this, contact support.",
      html: "<p>The password for your Hamsu account was changed. If you did not do this, contact support.</p>",
    });
    logInfo("identity-service", "password_changed_accepted_by_smtp", { purpose });
    return { delivered: true };
  } catch {
    logInfo("identity-service", "password_changed_smtp_send_failed", { purpose });
    return { delivered: false };
  }
}
