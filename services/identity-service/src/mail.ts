import nodemailer from "nodemailer";
import { logInfo } from "@hamsu/shared";

/** SMTP per D-122. Secrets from env / secret delivery — never logged. */
export async function sendOtpEmail(to: string, purpose: string, code: string) {
  const host = process.env.SMTP_HOST;
  if (!host) {
    // Dev fallback: do not invent delivery success to callers; log code only in non-prod.
    if (process.env.NODE_ENV !== "production") {
      logInfo("identity-service", "smtp_unconfigured_dev_otp", {
        to,
        purpose,
        // code intentionally omitted from structured fields via sanitize — still avoid
      });
      // eslint-disable-next-line no-console
      console.warn(`[identity-service] DEV OTP for ${purpose} → ${to}: ${code}`);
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
    text: `Your verification code is valid for a short time. Do not share it.`,
    // Body intentionally does not put code in subject; include in text for SMTP path:
    html: `<p>Your verification code: <strong>${code}</strong></p>`,
  });
  return { delivered: true as const };
}
