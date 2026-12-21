const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

/**
 * Map Persian and Arabic-Indic digits to ASCII, drop every other character and keep leading
 * zeros. For numeric identifiers and codes only — never for passwords, secrets or tokens.
 */
export function toAsciiDigits(raw: string, maxLength: number): string {
  const mapped = raw.replace(/[۰-۹٠-٩]/g, (char) => {
    const persian = PERSIAN_DIGITS.indexOf(char);
    if (persian >= 0) return String(persian);
    const arabic = ARABIC_DIGITS.indexOf(char);
    return arabic >= 0 ? String(arabic) : "";
  });
  return mapped.replace(/\D/g, "").slice(0, maxLength);
}

/** Map Persian and Arabic-Indic digits to ASCII without dropping leading zeros. */
export function normalizeOtpDigits(raw: string, length = 6): string {
  return toAsciiDigits(raw, length);
}

/** Server-authoritative remaining time, shown as MM:SS. Persian uses Persian digits. */
export function formatRemaining(totalSeconds: number, locale: "fa" | "en"): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  const clock = `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  if (locale !== "fa") return clock;
  return clock.replace(/\d/g, (digit) => PERSIAN_DIGITS[Number(digit)] ?? digit);
}
