import { useRouter } from "next/router";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "next-i18next/pages";
import { DateField } from "@/components/ui/DateField";
import { dateFieldLabels } from "@/components/ui/dateFieldLabels";
import { isoToDayNumber } from "@/lib/date/calendar";
import { instantToParts, partsToInstant } from "@/lib/market/calendar";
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

const isDay = (text: string) => isoToDayNumber(text) !== null;

/**
 * The text of a shared date field. The field reports what the person typed while it is not
 * yet a date; that text stays here, and the form above only ever receives a real date or "".
 */
function useDayText(value: string): [string, (text: string) => void] {
  const [text, setText] = useState(value);
  useEffect(() => {
    // Follow the form when it supplies or clears a date, but never erase a half-typed one.
    setText((current) => (value !== "" || isDay(current) ? value : current));
  }, [value]);
  return [text, setText];
}

type DateTimeProps = {
  id: string;
  label: string;
  /** UTC instant, or an empty string while no complete date and time is chosen. */
  value: string;
  onChange: (iso: string) => void;
  required?: boolean;
  error?: string;
};

/**
 * Date and time entry in platform time. The day uses the shared date field, so it is Jalali
 * on Persian pages and Gregorian on English ones; the time of day is two selects. A UTC
 * instant is reported only when all three are chosen, so a half-entered moment is never sent.
 */
export function DateTimeField({ id, label, value, onChange, required, error }: DateTimeProps) {
  const { t } = useTranslation(["market", "common"]);
  const { locale = "fa" } = useRouter();
  const initial = instantToParts(value);
  const [day, setDay] = useState(initial?.day ?? "");
  const [hour, setHour] = useState(initial ? String(initial.hour) : "");
  const [minute, setMinute] = useState(initial ? String(initial.minute) : "");

  function report(nextDay: string, nextHour: string, nextMinute: string) {
    const complete = isDay(nextDay) && nextHour !== "" && nextMinute !== "";
    onChange(complete ? partsToInstant({ day: nextDay, hour: Number(nextHour), minute: Number(nextMinute) }) ?? "" : "");
  }
  const timeSelect = (key: "hour" | "minute", current: string, count: number, set: (text: string) => void) => (
    <select
      id={`${id}-${key}`}
      aria-label={`${label} — ${t(`market:date.${key}`)}`}
      aria-invalid={error ? true : undefined}
      value={current}
      onChange={(event) => {
        set(event.target.value);
        report(day, key === "hour" ? event.target.value : hour, key === "minute" ? event.target.value : minute);
      }}
    >
      <option value="">{t(`market:date.${key}`)}</option>
      {Array.from({ length: count }, (_, n) => <option key={n} value={n}>{localDigits(n, locale, 2)}</option>)}
    </select>
  );
  const partial = !value && (day !== "" || hour !== "" || minute !== "");

  return (
    <div className={styles.dateField} role="group" aria-label={label}>
      <DateField
        id={id}
        label={label}
        value={day}
        locale={locale}
        labels={dateFieldLabels(t)}
        required={required}
        requiredLabel={t("market:required")}
        optionalLabel={t("market:optional")}
        error={error}
        onChange={(next) => {
          setDay(next);
          report(next, hour, minute);
        }}
      />
      <span className={styles.dateTime}>
        {timeSelect("hour", hour, 24, setHour)}
        <span aria-hidden="true">:</span>
        {timeSelect("minute", minute, 60, setMinute)}
      </span>
      <small id={`${id}-moment`} aria-live="polite">
        {value ? `${t("market:form.platformTime")}: ${formatInstant(value, locale)}` : t(partial ? "market:date.incomplete" : "market:form.platformTime")}
      </small>
    </div>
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
 * Date-only entry with the shared date field: Jalali on Persian pages, Gregorian on English
 * ones. The value is always a Gregorian `YYYY-MM-DD`, or "" while the text is not a date.
 */
export function DayField({ id, label, value, onChange, required, error }: DayProps) {
  const { t } = useTranslation(["market", "common"]);
  const { locale = "fa" } = useRouter();
  const [text, setText] = useDayText(value);
  return (
    <DateField
      id={id}
      label={label}
      value={text}
      locale={locale}
      labels={dateFieldLabels(t)}
      required={required}
      requiredLabel={t("market:required")}
      optionalLabel={t("market:optional")}
      error={error ?? (text !== "" && !isDay(text) ? t("market:date.invalidDay") : undefined)}
      onChange={(next) => {
        setText(next);
        onChange(isDay(next) ? next : "");
      }}
    />
  );
}
