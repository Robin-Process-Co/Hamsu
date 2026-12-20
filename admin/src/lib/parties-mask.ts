/**
 * Server-side masking for the D-142 parties directory.
 * Short or malformed values never return the complete identifier.
 */

export function maskEmail(email: string | null | undefined): string {
  const value = String(email || "").trim();
  const at = value.indexOf("@");
  if (at <= 0 || at === value.length - 1) return "***";
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  if (!domain || local.length === 0) return "***";
  return `${local[0]}***@${domain}`;
}

export function maskLastFour(value: string | null | undefined): string | null {
  if (value == null) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  if (raw.length <= 4) return "***";
  return `***${raw.slice(-4)}`;
}

/** Existing approved E.164 masking from identity verification-status. */
export function maskE164(e164: string | null | undefined): string | null {
  if (e164 == null) return null;
  const raw = String(e164).trim();
  if (!raw) return null;
  if (raw.length < 6) return "***";
  return `${raw.slice(0, 4)}***${raw.slice(-2)}`;
}

export function displayName(
  firstName: string | null | undefined,
  lastName: string | null | undefined,
): string | null {
  const parts = [firstName, lastName]
    .map((part) => (typeof part === "string" ? part.trim() : ""))
    .filter(Boolean);
  return parts.length ? parts.join(" ") : null;
}
