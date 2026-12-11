import { z } from "zod";
import { isValidIranianMobile, isValidIranianNationalId } from "./iran";
import { isOtpFormatValid, validatePassword } from "@/lib/auth/password";

/** Practical email shape for sign-in / registration (server re-validates). */
export const emailSchema = z
  .string()
  .trim()
  .min(1, "fieldRequired")
  .email("emailInvalid")
  .max(254, "emailInvalid");

/**
 * Password rules from Docs §4.2 — actionable failure via `passwordInvalid`.
 */
export const passwordSchema = z
  .string()
  .min(1, "fieldRequired")
  .refine((value) => validatePassword(value).valid, { message: "passwordInvalid" });

export const otpSchema = z
  .string()
  .refine((value) => isOtpFormatValid(value), { message: "otpInvalid" });

/** Login credentials step (email + password). OTP is a separate challenge. */
export const loginCredentialsSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "fieldRequired"),
});

export type LoginCredentialsValues = z.infer<typeof loginCredentialsSchema>;

/** Iranian individual registration details (initial fields only). */
export const iranianRegistrationDetailsSchema = z.object({
  firstName: z.string().trim().min(1, "fieldRequired"),
  lastName: z.string().trim().min(1, "fieldRequired"),
  nationalId: z
    .string()
    .trim()
    .refine(isValidIranianNationalId, { message: "nationalIdInvalid" }),
  mobile: z
    .string()
    .trim()
    .refine(isValidIranianMobile, { message: "mobileInvalid" }),
  email: emailSchema,
  termsAccepted: z
    .boolean()
    .refine((value) => value === true, { message: "termsRequired" }),
});

export type IranianRegistrationDetailsValues = z.infer<
  typeof iranianRegistrationDetailsSchema
>;

/** Maps Zod issue messages (i18n keys) into Formik fieldErrors. */
export function zodToFieldErrors(
  error: z.ZodError,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "_form";
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}
