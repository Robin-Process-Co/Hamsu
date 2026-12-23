import { useRouter } from "next/router";
import { useState, type ReactNode } from "react";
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

type SelectProps = {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<{ value: string; label: string }>;
  /** Text of the empty choice; omit it when a value is always chosen. */
  placeholder?: string;
  tag?: string;
  help?: ReactNode;
  error?: string;
  disabled?: boolean;
};

/** Native select with the market field layout: label, optional tag, help and error. */
export function SelectField({ id, label, value, onChange, options, placeholder, tag, help, error, disabled }: SelectProps) {
  return (
    <label className={styles.control} htmlFor={id}>
      <span>{label}{tag ? <> <span className={styles.fieldTag}>{tag}</span></> : null}</span>
      <select id={id} value={value} disabled={disabled} aria-invalid={error ? true : undefined} onChange={(event) => onChange(event.target.value)}>
        {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      {help ? <small>{help}</small> : null}
      {error ? <span className={styles.fieldError} role="alert">{error}</span> : null}
    </label>
  );
}

type DayProps = {
  id: string;
  label: string;
  /** Calendar date as `YYYY-MM-DD`, or an empty string while no complete date is chosen. */
  value: string;
  onChange: (iso: string) => void;
  required?: boolean;
  error?: string;
};

/**
 * Date-only entry with the same selects and calendar rules as {@link DateTimeField}: Jalali on
 * Persian pages, Gregorian on English ones. The value is always a Gregorian `YYYY-MM-DD`.
 */
export function DayField({ id, label, value, onChange, required, error }: DayProps) {
  const { t } = useTranslation("market");
  const { locale = "fa" } = useRouter();
  const kind = calendarFor(locale);
  const fromIso = (iso: string) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    if (!match) return null;
    // Noon platform time names the same calendar day in both calendars.
    return instantToParts(partsToInstant({ year: Number(match[1]), month: Number(match[2]), day: Number(match[3]), hour: 12, minute: 0 }, "gregorian"), kind);
  };
  const [draft, setDraft] = useState(() => {
    const parts = fromIso(value);
    return parts ? { year: String(parts.year), month: String(parts.month), day: String(parts.day) } : { year: "", month: "", day: "" };
  });
  const now = instantToParts(new Date().toISOString(), kind)!;
  const years = new Set([now.year, now.year + 1, now.year + 2]);
  if (draft.year) years.add(Number(draft.year));
  const dayCount = draft.year && draft.month ? daysInMonth(kind, Number(draft.year), Number(draft.month)) : 31;

  function change(key: "year" | "month" | "day", text: string) {
    const next = { ...draft, [key]: text };
    if (next.year && next.month && next.day && Number(next.day) > daysInMonth(kind, Number(next.year), Number(next.month))) next.day = "";
    setDraft(next);
    const instant = next.year && next.month && next.day
      ? partsToInstant({ year: Number(next.year), month: Number(next.month), day: Number(next.day), hour: 12, minute: 0 }, kind)
      : null;
    const g = instantToParts(instant, "gregorian");
    onChange(g ? `${g.year}-${String(g.month).padStart(2, "0")}-${String(g.day).padStart(2, "0")}` : "");
  }

  const select = (key: "year" | "month" | "day", options: Array<[number, string]>) => (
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
  const days: Array<[number, string]> = Array.from({ length: dayCount }, (_, i) => [i + 1, localDigits(i + 1, locale)]);
  const months: Array<[number, string]> = Array.from({ length: 12 }, (_, i) => [i + 1, t(`market:date.months.${kind}.${i + 1}`)]);
  const partial = !value && (draft.year !== "" || draft.month !== "" || draft.day !== "");

  return (
    <fieldset className={styles.dateField}>
      <legend>
        <span>{label}</span>
        <span className={styles.fieldTag}>{t(required ? "market:required" : "market:optional")}</span>
      </legend>
      <div className={styles.dateRow}>
        {select("day", days)}
        {select("month", months)}
        {select("year", [...years].sort((a, b) => a - b).map((y) => [y, localDigits(y, locale)]))}
      </div>
      {partial ? <small>{t("market:date.incomplete")}</small> : null}
      {error ? <p className={styles.fieldError} role="alert">{error}</p> : null}
      {value || partial ? (
        <button
          type="button"
          className={styles.textButton}
          onClick={() => {
            setDraft({ year: "", month: "", day: "" });
            onChange("");
          }}
        >
          {t("market:date.clear")}
        </button>
      ) : null}
    </fieldset>
  );
}
