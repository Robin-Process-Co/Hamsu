/**
 * Normalize OTP / TOTP digit strings for Admin login.
 * Supports ASCII, Arabic-Indic (U+0660–U+0669), and Persian (U+06F0–U+06F9) digits.
 * Result is an ASCII digit string; leading zeros are preserved.
 */
export function normalizeOtpDigits(raw: string): string {
  let out = "";
  for (const ch of raw) {
    const code = ch.codePointAt(0);
    if (code === undefined) continue;
    if (code >= 0x30 && code <= 0x39) {
      out += ch;
      continue;
    }
    if (code >= 0x0660 && code <= 0x0669) {
      out += String(code - 0x0660);
      continue;
    }
    if (code >= 0x06f0 && code <= 0x06f9) {
      out += String(code - 0x06f0);
      continue;
    }
  }
  return out;
}

/** Keep at most `maxLen` ASCII digits after Eastern/ASCII normalization. */
export function normalizeOtpInput(raw: string, maxLen = 6): string {
  return normalizeOtpDigits(raw).slice(0, maxLen);
}

export function isCompleteTotpCode(raw: string, digits = 6): boolean {
  const normalized = normalizeOtpDigits(raw);
  return normalized.length === digits && /^\d+$/.test(normalized);
}
