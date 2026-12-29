import { formatDecimal } from "./decimal";
import { formatInstant } from "./time";

/** Reasons opportunity-service gives with `OUTSIDE_OPERATING_HOURS` (Decision D-236). */
export const OPERATING_HOURS_REASONS = ["SCHEDULE_SPANS_DAYS", "DAY_CLOSED", "STARTS_BEFORE_OPENING", "ENDS_AFTER_CLOSING"] as const;
export const WEEKDAYS = ["saturday", "sunday", "monday", "tuesday", "wednesday", "thursday", "friday"] as const;

type Translate = (key: string, values?: Record<string, string>) => string;

const TIME = /^\d{2}:\d{2}$/;
const listed = (list: readonly string[], value: unknown): value is string => typeof value === "string" && list.includes(value);

/**
 * What a refused schedule needs besides its general message: the rule that failed, with the hours or
 * the latest end the server stated. Null when the answer does not carry it; nothing is guessed.
 */
export function scheduleRefusalDetail(code: string, details: Record<string, unknown> | undefined, t: Translate, locale: string): string | null {
  if (code === "COMPETITION_ENDS_AFTER_DELIVERY_START") {
    const latest = details?.latestEnd;
    if (typeof latest !== "string" || Number.isNaN(Date.parse(latest))) return null;
    return `${t("market:form.latestEnd")} ${formatInstant(latest, locale)}`;
  }
  if (code !== "OUTSIDE_OPERATING_HOURS" || !listed(OPERATING_HOURS_REASONS, details?.reason)) return null;
  const reason = details!.reason as string;
  if (reason === "SCHEDULE_SPANS_DAYS") return t(`market:form.outsideHours.${reason}`);
  if (!listed(WEEKDAYS, details!.weekday)) return null;
  const day = t(`market:form.weekdays.${details!.weekday}`);
  if (reason === "DAY_CLOSED") return t(`market:form.outsideHours.${reason}`, { day });
  const { open, close, timeZone } = details as Record<string, unknown>;
  if (typeof open !== "string" || typeof close !== "string" || !TIME.test(open) || !TIME.test(close)) return null;
  // The form states every time in Tehran time; hours of another zone are named as such.
  const zone = timeZone === "Asia/Tehran" || typeof timeZone !== "string" ? t("market:form.platformTime") : timeZone;
  const clock = (time: string) => time.split(":").map((part) => formatDecimal(part, locale)).join(":");
  return t(`market:form.outsideHours.${reason}`, { day, open: clock(open), close: clock(close), zone });
}
