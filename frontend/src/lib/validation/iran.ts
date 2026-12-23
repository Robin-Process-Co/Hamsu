/**
 * Iranian identifier validators for main-plane registration/auth UI.
 * Aligns with `user-registration-authentication.md` Iranian individual fields.
 * Server DTO validation remains authoritative.
 */

/**
 * Maps Persian and Arabic-Indic digits to Latin digits and keeps every other character, so
 * leading zeros and a "+" prefix survive. Identifiers only — never passwords, secrets or tokens.
 */
export function toLatinDigits(raw: string): string {
  return raw.replace(/[\u06F0-\u06F9\u0660-\u0669]/g, (ch) => {
    const code = ch.charCodeAt(0);
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
  });
}

/**
 * Validates Iranian national ID (کد ملی): 10 digits + official checksum.
 * Rejects all-same-digit sequences commonly used as invalid placeholders.
 */
export function isValidIranianNationalId(raw: string): boolean {
  const value = raw.trim();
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

/**
 * Accepts common Iran mobile entry forms and returns E.164 `+98…` when valid.
 * Examples: `09121234567`, `9121234567`, `+989121234567`, `00989121234567`.
 */
export function normalizeIranianMobile(raw: string): string | null {
  const digits = raw.replace(/[\s\-()]/g, "").trim();
  let national: string | null = null;

  if (/^\+98\d{10}$/.test(digits)) {
    national = digits.slice(3);
  } else if (/^0098\d{10}$/.test(digits)) {
    national = digits.slice(4);
  } else if (/^98\d{10}$/.test(digits)) {
    national = digits.slice(2);
  } else if (/^09\d{9}$/.test(digits)) {
    national = digits.slice(1);
  } else if (/^9\d{9}$/.test(digits)) {
    national = digits;
  }

  if (!national || !/^9\d{9}$/.test(national)) return null;
  return `+98${national}`;
}

/** True when the value is a valid Iranian mobile in a supported input form. */
export function isValidIranianMobile(raw: string): boolean {
  return normalizeIranianMobile(raw) !== null;
}
