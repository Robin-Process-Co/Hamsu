import { useRouter } from "next/router";
import { useState } from "react";
import { useTranslation } from "next-i18next/pages";
import { calendarFor, daysInMonth, instantToParts, partsToInstant, type DateParts } from "@/lib/market/calendar";
import { localDigits } from "@/lib/market/decimal";
import { formatInstant } from "@/lib/market/time";
import styles from "./market.module.css";

type CheckProps = { id: string; label: string; checked: boolean; onChange: (checked: boolean) => void; required?: boolean };

/** Checkbox with a full-row touch target whose box keeps its size next to a long label. */
export function Check({ id, label, checked, onChange, required }: CheckProps) {
  return (
    <label className={styles.check} htmlFor={id}>
      <input id={id} type="checkbox" checked={checked} required={required} onChange={(event) => onChange(event.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

type PartKey = keyof DateParts;
type Draft = Record<PartKey, string>;
const EMPTY: Draft = { year: "", month: "", day: "", hour: "", minute: "" };

type DateTimeProps = {
  id: string;
  label: string;
  /** UTC instant, or an empty string while no complete date is chosen. */
  value: string;
  onChange: (iso: string) => void;
  required?: boolean;
  error?: string;
};

/**
 * Date and time entry in platform time: Jalali calendar on Persian pages, Gregorian on
 * English ones. It reports a UTC instant only when every part is chosen, so a half-entered
 * date is never sent. Plain selects keep it usable by keyboard, touch and screen reader.
 */
export function DateTimeField({ id, label, value, onChange, required, error }: DateTimeProps) {
  const { t } = useTranslation("market");
  const { locale = "fa" } = useRouter();
  const kind = calendarFor(locale);
  const [draft, setDraft] = useState<Draft>(() => {
    const parts = instantToParts(value, kind);
    return parts ? { year: String(parts.year), month: String(parts.month), day: String(parts.day), hour: String(parts.hour), minute: String(parts.minute) } : EMPTY;
  });

  const now = instantToParts(new Date().toISOString(), kind)!;
  const years = new Set([now.year, now.year + 1, now.year + 2]);
  if (draft.year) years.add(Number(draft.year));
  const dayCount = draft.year && draft.month ? daysInMonth(kind, Number(draft.year), Number(draft.month)) : 31;

  function change(key: PartKey, text: string) {
    const next = { ...draft, [key]: text };
    // A day that the newly chosen month does not have is cleared instead of silently moved.
    if (next.year && next.month && next.day && Number(next.day) > daysInMonth(kind, Number(next.year), Number(next.month))) next.day = "";
    setDraft(next);
    const complete = (Object.keys(EMPTY) as PartKey[]).every((k) => next[k] !== "");
    const iso = complete
      ? partsToInstant({ year: Number(next.year), month: Number(next.month), day: Number(next.day), hour: Number(next.hour), minute: Number(next.minute) }, kind)
      : null;
    onChange(iso ?? "");
  }

  const select = (key: PartKey, options: Array<[number, string]>) => (
    <select
      id={`${id}-${key}`}
      aria-label={`${label} — ${t(`market:date.${key}`)}`}
      aria-invalid={error ? true : undefined}
      value={draft[key]}
      onChange={(event) => change(key, event.target.value)}
    >
      <option value="">{t(`market:date.${key}`)}</option>
      {options.map(([n, text]) => <option key={n} value={n}>{text}</option>)}
    </select>
  );
  const range = (from: number, to: number, pad = 1): Array<[number, string]> =>
    Array.from({ length: to - from + 1 }, (_, i) => [from + i, localDigits(from + i, locale, pad)]);
  const months: Array<[number, string]> = Array.from({ length: 12 }, (_, i) => [i + 1, t(`market:date.months.${kind}.${i + 1}`)]);
  const partial = !value && (Object.keys(EMPTY) as PartKey[]).some((k) => draft[k] !== "");

  return (
    <fieldset className={styles.dateField} aria-describedby={`${id}-help`}>
      <legend>
        <span>{label}</span>
        <span className={styles.fieldTag}>{t(required ? "market:required" : "market:optional")}</span>
      </legend>
      <div className={styles.dateRow}>
        {select("day", range(1, dayCount))}
        {select("month", months)}
        {select("year", [...years].sort((a, b) => a - b).map((y) => [y, localDigits(y, locale)]))}
        <span className={styles.dateTime}>
          {select("hour", range(0, 23, 2))}
          <span aria-hidden="true">:</span>
          {select("minute", range(0, 59, 2))}
        </span>
      </div>
      <small id={`${id}-help`}>
        {value ? `${t("market:form.platformTime")}: ${formatInstant(value, locale)}` : t(partial ? "market:date.incomplete" : "market:form.platformTime")}
      </small>
      {error ? <p className={styles.fieldError} role="alert">{error}</p> : null}
      {value || partial ? (
        <button
          type="button"
          className={styles.textButton}
          onClick={() => {
            setDraft(EMPTY);
            onChange("");
          }}
        >
          {t("market:date.clear")}
        </button>
      ) : null}
    </fieldset>
  );
}
