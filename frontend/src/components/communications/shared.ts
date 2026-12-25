export type ViewState = "ready" | "loading" | "error";

/** Persian calendar for Persian, Gregorian for English; Tehran time (D-097). */
export function formatMoment(iso: string, language: string): string {
  return new Intl.DateTimeFormat(language === "en" ? "en-GB" : "fa-IR", {
    timeZone: "Asia/Tehran", dateStyle: "medium", timeStyle: "short",
  }).format(new Date(iso));
}
