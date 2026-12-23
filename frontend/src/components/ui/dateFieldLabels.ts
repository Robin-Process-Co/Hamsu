import type { DateFieldLabels } from "./DateField";

/** DateField labels from the `common` namespace (`date.*`). */
export function dateFieldLabels(t: (key: string) => string): DateFieldLabels {
  return {
    openCalendar: t("common:date.openCalendar"),
    previousMonth: t("common:date.previousMonth"),
    nextMonth: t("common:date.nextMonth"),
    month: t("common:date.month"),
    year: t("common:date.year"),
    close: t("common:date.close"),
    format: t("common:date.format"),
    placeholder: t("common:date.placeholder"),
  };
}
