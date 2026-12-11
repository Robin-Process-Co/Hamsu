import nodemailer from "nodemailer";
import { logInfo } from "@hamsu/shared";

/**
 * SMTP delivery for OTP/purpose emails (D-122).
 * Never logs passwords, OTPs, tokens, or full message bodies (user-registration-authentication.md).
 */
export async function sendOtpEmail(to: string, purpose: string, code: string) {
  const host = process.env.SMTP_HOST;
  if (!host) {
    if (process.env.NODE_ENV !== "production") {
      logInfo("identity-service", "smtp_unconfigured_dev_otp", {
        purpose,
        toDomain: to.includes("@") ? to.split("@")[1] : "unknown",
        // OTP code intentionally omitted from logs
      });
    }
    return { delivered: false as const, reason: "smtp_unconfigured" };
  }

  const transporter = nodemailer.createTransport({
    host,
    port: Number(process.env.SMTP_PORT || 587),
    secure: false,
    auth: process.env.SMTP_USER
      ? {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASSWORD,
        }
      : undefined,
  });

  await transporter.sendMail({
    from: process.env.SMTP_FROM || "noreply@hamsu.local",
    to,
    subject: `Hamsu ${purpose}`,
    text: `Your verification code is ${code}. It is valid for a short time. Do not share it.`,
    html: `<p>Your verification code: <strong>${code}</strong></p><p>Do not share this code.</p>`,
  });
  logInfo("identity-service", "otp_email_accepted_by_smtp", { purpose });
  return { delivered: true as const };
}
