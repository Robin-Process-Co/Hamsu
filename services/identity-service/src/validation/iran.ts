/**
 * Iranian national ID and mobile validators shared by NestJS DTOs.
 * Mirrors frontend rules; server remains authoritative for acceptance.
 */

/**
 * Maps Persian (U+06F0–U+06F9) and Arabic-Indic (U+0660–U+0669) digits to Latin digits and
 * leaves every other character as it is, so leading zeros and a "+" prefix survive.
 * For identifiers only — never apply to passwords, secrets or tokens.
 */
export function toLatinDigits(raw: string): string {
  return String(raw ?? "").replace(/[\u06F0-\u06F9\u0660-\u0669]/g, (ch) => {
    const code = ch.charCodeAt(0);
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
  });
}

/** Class-transformer hook: canonical Latin digits for a string identifier, untouched otherwise. */
export function latinDigitsTransform({ value }: { value: unknown }): unknown {
  return typeof value === "string" ? toLatinDigits(value).trim() : value;
}

/** Iranian national ID (کد ملی) — 10 digits + checksum. */
export function isValidIranianNationalId(raw: string): boolean {
  const value = String(raw ?? "").trim();
  if (!/^\d{10}$/.test(value)) return false;
  if (/^(\d)\1{9}$/.test(value)) return false;

  const digits = value.split("").map((d) => Number(d));
  const check = digits[9];
  const sum = digits
    .slice(0, 9)
    .reduce((acc, digit, index) => acc + digit * (10 - index), 0);
  const remainder = sum % 11;
  const expected = remainder < 2 ? remainder : 11 - remainder;
  return check === expected;
}

/** Normalize Iran mobile to E.164 (+98…) or null when invalid. */
export function normalizeIranianMobile(raw: string): string | null {
  const digits = String(raw ?? "")
    .replace(/[\s\-()]/g, "")
    .trim();
  let national: string | null = null;

  if (/^\+98\d{10}$/.test(digits)) national = digits.slice(3);
  else if (/^0098\d{10}$/.test(digits)) national = digits.slice(4);
  else if (/^98\d{10}$/.test(digits)) national = digits.slice(2);
  else if (/^09\d{9}$/.test(digits)) national = digits.slice(1);
  else if (/^9\d{9}$/.test(digits)) national = digits;

  if (!national || !/^9\d{9}$/.test(national)) return null;
  return `+98${national}`;
}

export function isValidIranianMobile(raw: string): boolean {
  return normalizeIranianMobile(raw) !== null;
}

/** Password policy from user-registration-authentication.md §4.2. */
export function isValidPasswordPolicy(password: string): boolean {
  if (!password || password.length < 8) return false;
  if (!/[A-Z]/.test(password)) return false;
  if (!/[a-z]/.test(password)) return false;
  if (!/\d/.test(password)) return false;
  if (!/[^A-Za-z0-9]/.test(password)) return false;
  return true;
}

export function maskE164(e164: string): string {
  if (e164.length < 6) return "***";
  return `${e164.slice(0, 4)}***${e164.slice(-2)}`;
}
