import { isoToDayNumber } from "./date/calendar";
import { toLatinDigits } from "./support-policy-form";

/** Whether a value of `DateField` is a real day. Otherwise it is empty or the text as it was typed. */
export const isDay = (value: string): boolean => isoToDayNumber(value) !== null;

export const INVALID_DAY = "این تاریخ در تقویم شمسی وجود ندارد یا کامل نیست. آن را مانند ۱۴۰۵/۰۹/۲۹ بنویسید.";

/** A time of the day in 24 hours, as `09:15`, from Persian, Arabic or Latin digits. Null for anything else. */
export function parseTimeInput(text: string): string | null {
  const match = /^(\d{1,2})\s*[:.]\s*(\d{2})$/.exec(toLatinDigits(text).trim());
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return null;
  return `${match[1].padStart(2, "0")}:${match[2]}`;
}
