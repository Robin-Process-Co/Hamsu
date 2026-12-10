/**
 * Password rules from Docs/user-registration-authentication.md §4.2.
 * Client-side checks only; server remains authoritative when connected.
 */
export type PasswordRuleId =
  | "minLength"
  | "upper"
  | "lower"
  | "digit"
  | "symbol";

export const PASSWORD_RULES: { id: PasswordRuleId; test: (value: string) => boolean }[] = [
  { id: "minLength", test: (value) => value.length >= 8 },
  { id: "upper", test: (value) => /[A-Z]/.test(value) },
  { id: "lower", test: (value) => /[a-z]/.test(value) },
  { id: "digit", test: (value) => /\d/.test(value) },
  { id: "symbol", test: (value) => /[^A-Za-z0-9]/.test(value) },
];

export function validatePassword(password: string): {
  valid: boolean;
  failed: PasswordRuleId[];
} {
  const failed = PASSWORD_RULES.filter((rule) => !rule.test(password)).map(
    (rule) => rule.id,
  );
  return { valid: failed.length === 0, failed };
}

/** OTP format from §5.2 — six digits. Timing/limits remain server-authoritative. */
export const OTP_DIGIT_COUNT = 6;

export function isOtpFormatValid(code: string): boolean {
  return new RegExp(`^\\d{${OTP_DIGIT_COUNT}}$`).test(code);
}

/** Spec §5.2 resend interval floor — UI countdown only; server enforces. */
export const OTP_RESEND_INTERVAL_SECONDS = 60;
