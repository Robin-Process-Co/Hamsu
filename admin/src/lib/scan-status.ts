/**
 * Condition of the malware scanner and of the files it has to judge, as identity-service reports it (D-206).
 * Free of React and of server code: the route, the page and the test use the same reading.
 */
export const SYSTEM_MONITORING_VIEW = "system_monitoring:view";

const CONDITIONS = ["not_configured", "unreachable", "outdated", "ready"] as const;
export type ScannerCondition = (typeof CONDITIONS)[number];
export type ScanStatus = {
  checkedAt: string;
  accepting: boolean;
  scanner: {
    condition: ScannerCondition;
    engine: string | null;
    signatureVersion: number | null;
    signaturesAt: string | null;
    maxSignatureAgeHours: number | null;
  };
  files: { pending: number; failed: number; clean: number; infected: number };
  oldestWaitingAt: string | null;
};

const isTime = (value: unknown): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value));
const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;
const orNull = <T>(value: unknown, is: (v: unknown) => v is T): value is T | null => value === null || is(value);
const isText = (value: unknown): value is string => typeof value === "string";
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** The answer with its known fields only, or null when it is not one: a part that is missing must not read as "no files". */
export function parseScanStatus(value: unknown): ScanStatus | null {
  const body = (value ?? {}) as Record<string, unknown>;
  const scanner = (body.scanner ?? {}) as Record<string, unknown>;
  const files = (body.files ?? {}) as Record<string, unknown>;
  const { checkedAt, accepting, oldestWaitingAt } = body;
  const { condition, engine, signatureVersion, signaturesAt, maxSignatureAgeHours } = scanner;
  const { pending, failed, clean, infected } = files;
  if (!isTime(checkedAt) || typeof accepting !== "boolean" || !orNull(oldestWaitingAt, isTime)) return null;
  if (!CONDITIONS.includes(condition as ScannerCondition) || !orNull(engine, isText) || !orNull(signatureVersion, isCount)) return null;
  if (!orNull(signaturesAt, isTime) || !orNull(maxSignatureAgeHours, isNumber)) return null;
  if (!isCount(pending) || !isCount(failed) || !isCount(clean) || !isCount(infected)) return null;
  return {
    checkedAt, accepting, oldestWaitingAt,
    scanner: { condition: condition as ScannerCondition, engine, signatureVersion, signaturesAt, maxSignatureAgeHours },
    files: { pending, failed, clean, infected },
  };
}

const fa = (value: number) => value.toLocaleString("fa-IR");

/** Whole hours between the signatures and the reading, or null without a date. */
export function signatureAgeHours(status: ScanStatus): number | null {
  const { signaturesAt } = status.scanner;
  return signaturesAt === null ? null : Math.max(0, Math.floor((Date.parse(status.checkedAt) - Date.parse(signaturesAt)) / 3_600_000));
}

export type ScanAlert = { id: string; tone: "error" | "warning"; text: string };

/** What an operator has to know at once, the most serious first. Empty when nothing needs attention. */
export function scanAlerts(status: ScanStatus): ScanAlert[] {
  const { scanner, files } = status;
  const alerts: ScanAlert[] = [];
  if (scanner.condition === "unreachable") {
    alerts.push({ id: "unreachable", tone: "error", text: "اسکنر پاسخ نمی‌دهد. تا پاسخ دوبارهٔ آن هیچ فایلی تأیید نمی‌شود و فایل‌ها در قرنطینه می‌مانند." });
  }
  if (scanner.condition === "outdated") {
    const limit = scanner.maxSignatureAgeHours === null ? "" : ` (حد مجاز: ${fa(scanner.maxSignatureAgeHours)} ساعت)`;
    alerts.push({
      id: "outdated", tone: "error",
      text: scanner.signaturesAt === null
        ? "تاریخ فهرست بدافزارهای اسکنر معلوم نیست. تا رسیدن فهرست تازه هیچ فایلی بررسی نمی‌شود."
        : `فهرست بدافزارهای اسکنر قدیمی است${limit}. تا رسیدن فهرست تازه هیچ فایلی بررسی نمی‌شود.`,
    });
  }
  if (scanner.condition === "not_configured") {
    alerts.push({ id: "not_configured", tone: "warning", text: "اسکنر روی این سرور راه‌اندازی نشده است. تا آن زمان هیچ مدرکی از کاربران پذیرفته نمی‌شود." });
  }
  if (files.infected > 0) {
    alerts.push({ id: "infected", tone: "warning", text: `${fa(files.infected)} فایل رد شده است: اسکنر در آن‌ها بدافزار یافته یا نتوانسته محتوایشان را کامل بخواند. هیچ‌کدام از قرنطینه بیرون نمی‌آیند.` });
  }
  if (files.failed > 0) {
    alerts.push({ id: "failed", tone: "warning", text: `بررسی ${fa(files.failed)} فایل ناموفق بوده است و خودکار دوباره انجام می‌شود.` });
  }
  return alerts;
}
