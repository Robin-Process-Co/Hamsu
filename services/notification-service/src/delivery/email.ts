import { readFileSync } from "fs";
import nodemailer from "nodemailer";
import type { ChannelProvider, SendResult } from "./providers";

const readFile = (path: string | undefined): string | undefined => {
  if (!path) return undefined;
  try {
    return readFileSync(path, "utf8").replace(/\r?\n$/, "") || undefined;
  } catch {
    return undefined;
  }
};

/**
 * The SMTP settings of the platform (Decisions D-122, D-128): the Admin-managed overlay
 * file over environment defaults, and the password from the secret file. With the Vault
 * backend the environment password is never used. Read on every send, so a change applies
 * without a restart.
 */
export function smtpSettings() {
  let overlay: { host?: string; port?: number; user?: string; from?: string } = {};
  try {
    overlay = JSON.parse(readFile(process.env.SMTP_SETTINGS_PATH) || "{}") || {};
  } catch {
    // An unreadable overlay leaves the environment defaults.
  }
  const port = Number(overlay.port ?? process.env.SMTP_PORT ?? 587);
  const filePassword = readFile(process.env.SMTP_PASSWORD_FILE);
  const vault = (process.env.SMTP_SECRET_BACKEND || "").trim().toLowerCase() === "vault";
  return {
    host: (overlay.host || process.env.SMTP_HOST || "").trim() || undefined,
    port: Number.isFinite(port) ? port : 587,
    user: (overlay.user ?? process.env.SMTP_USER ?? "").trim() || undefined,
    from: (overlay.from || process.env.SMTP_FROM || "").trim() || "noreply@hamsu.local",
    password: vault ? filePassword : filePassword ?? (process.env.SMTP_PASSWORD || undefined),
  };
}

/** A failure before the message data was offered is a refusal; anything later may have been sent. */
export function classifySmtpError(err: unknown): SendResult {
  const e = err as { code?: string; command?: string; responseCode?: number };
  const errorCode = `SMTP_${e.responseCode ?? (e.code || "ERROR")}`;
  const beforeData = e.command === "CONN" || /^(AUTH|EHLO|HELO|STARTTLS|MAIL|RCPT)/.test(e.command || "");
  const notReached = e.code === "EDNS" || e.code === "EAUTH" || e.code === "EENVELOPE";
  return e.responseCode || beforeData || notReached
    ? { outcome: "refused", errorCode }
    : { outcome: "unknown", errorCode };
}

/** Credentials are sent only over TLS: implicit on port 465, otherwise STARTTLS is required. */
export function smtpTransportOptions(settings: ReturnType<typeof smtpSettings>) {
  const secure = settings.port === 465;
  return {
    host: settings.host,
    port: settings.port,
    secure,
    requireTLS: !secure && Boolean(settings.user),
    auth: settings.user ? { user: settings.user, pass: settings.password } : undefined,
    connectionTimeout: 15_000,
    socketTimeout: 30_000,
  };
}

export const smtpEmail: ChannelProvider = {
  name: "smtp",
  async send(message) {
    const settings = smtpSettings();
    if (!settings.host) return { outcome: "unavailable", errorCode: "SMTP_NOT_CONFIGURED" };
    const transport = nodemailer.createTransport(smtpTransportOptions(settings));
    try {
      const info = await transport.sendMail({
        from: settings.from,
        to: message.to,
        subject: message.subject || "Hamsu",
        text: message.text,
        messageId: `<${message.messageKey}@hamsu.notification>`,
      });
      return { outcome: "accepted", providerMessageId: info.messageId ?? null };
    } catch (err) {
      return classifySmtpError(err);
    }
  },
};
