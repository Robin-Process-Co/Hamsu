import type { AccountSession } from "@/lib/auth/api";

/** Presentation only: Jalali calendar and Tehran time for Persian, without changing the instant. */
export function formatSessionTime(iso: string, locale: string): string {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return "";
  const tag = locale.startsWith("fa") ? "fa-IR-u-ca-persian" : "en-GB";
  return new Intl.DateTimeFormat(tag, {
    timeZone: "Asia/Tehran",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(instant);
}

/** The current session first, then the most recently active. */
export function orderSessions(sessions: AccountSession[]): AccountSession[] {
  return [...sessions].sort((a, b) => {
    if (a.current !== b.current) return a.current ? -1 : 1;
    return Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt);
  });
}

/** The earlier of the idle and absolute limits; the server enforces both. */
export function sessionEndsAt(session: AccountSession): string {
  return Date.parse(session.idleExpiresAt) <= Date.parse(session.absoluteExpiresAt)
    ? session.idleExpiresAt
    : session.absoluteExpiresAt;
}
