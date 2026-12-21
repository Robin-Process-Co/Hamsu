/** Statuses stored on verification_case. Unknown values stay visible as server text. */
export const VERIFICATION_CASE_STATUSES = [
  "not_started",
  "in_progress",
  "under_review",
  "correction_required",
  "approved",
  "rejected",
  "technical_failure",
] as const;

export const REGISTRATION_LIFECYCLES = [
  "pending_email",
  "pending_password",
  "active_restricted",
  "active",
  "deactivated_incomplete",
] as const;

export function isKnownLifecycle(value: string): boolean {
  return (REGISTRATION_LIFECYCLES as readonly string[]).includes(value);
}

export function isKnownCaseStatus(value: string): boolean {
  return (VERIFICATION_CASE_STATUSES as readonly string[]).includes(value);
}

/** Presentation only. Does not change the stored instant. */
export function formatWorkspaceDate(locale: string, now: Date): string {
  const tag = locale.startsWith("fa") ? "fa-IR-u-ca-persian" : "en-GB";
  return new Intl.DateTimeFormat(tag, {
    timeZone: "Asia/Tehran",
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(now);
}

/** Relative text is informational. A zero remainder does not close a competition. */
export function deadlinePresentation(iso: string, now: Date, locale: string): {
  absolute: string;
  remainingMs: number;
} | null {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return null;
  const tag = locale.startsWith("fa") ? "fa-IR-u-ca-persian" : "en-GB";
  const absolute = new Intl.DateTimeFormat(tag, {
    timeZone: "Asia/Tehran",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(instant);
  return { absolute, remainingMs: instant.getTime() - now.getTime() };
}
