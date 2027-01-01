import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  type CalendarSystem,
  calendarForLocale,
  dayNumberToIso,
  formatDateDisplay,
  formatDateInput,
  fromDayNumber,
  isoToDayNumber,
  localizeDigits,
  monthLength,
  monthNames,
  parseDateInput,
  toDayNumber,
  todayIso,
  weekdayNames,
  weekdayOf,
  weekStart,
} from "@/lib/date/calendar";
import styles from "./Field.module.css";
import pickerStyles from "./DateField.module.css";

/**
 * The value for what a person typed: the ISO day, empty, or the text itself when it is no day of the calendar.
 * `1370-07-31` is no Jalali day but reads as an ISO day of the year 1370, so such a text is given back with slashes.
 */
export function typedDate(raw: string, calendar: CalendarSystem): string {
  const parsed = parseDateInput(raw, calendar);
  if (parsed.kind === "valid") return parsed.iso;
  return raw.trim().replace(/-/g, "/");
}

/**
 * Text the date field needs from the page's translations.
 * Keys live in `common.json` under `date.*`.
 */
export type DateFieldLabels = {
  openCalendar: string;
  previousMonth: string;
  nextMonth: string;
  month: string;
  year: string;
  close: string;
  /** Visible format hint, for example "Year/month/day, Jalali calendar". */
  format: string;
  /** Example value shown while empty. */
  placeholder: string;
};

export type DateFieldProps = {
  id: string;
  label: string;
  /** Canonical ISO `YYYY-MM-DD`, `""` when empty, otherwise the raw invalid text. */
  value: string;
  /**
   * Receives the canonical ISO date when the text is a real date in the page's
   * calendar, `""` when empty, and otherwise the person's text unchanged, which
   * is never ISO-shaped, so ISO validators reject it.
   */
  onChange: (value: string) => void;
  locale: string;
  /**
   * Calendar override for source-document dates that keep their own calendar,
   * such as an Iranian national-card birth date. Defaults to the page calendar.
   */
  calendar?: CalendarSystem;
  labels: DateFieldLabels;
  /** Inclusive ISO bounds. */
  min?: string;
  max?: string;
  required?: boolean;
  requiredLabel?: string;
  optionalLabel?: string;
  helpText?: string;
  error?: string;
  disabled?: boolean;
};

function Glyph({ d }: { d: string }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

const CALENDAR = "M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z";
const CHEVRON_LEFT = "m14 6-6 6 6 6";
const CHEVRON_RIGHT = "m10 6 6 6-6 6";

function clampDay(day: number, min: number | null, max: number | null): number {
  if (min !== null && day < min) return min;
  if (max !== null && day > max) return max;
  return day;
}

/**
 * Date-only input in the page's calendar: Jalali on Persian pages, Gregorian on
 * English pages. Typing and the calendar grid both produce one canonical ISO date.
 */
export function DateField({
  id,
  label,
  value,
  onChange,
  locale,
  calendar: calendarOverride,
  labels,
  min,
  max,
  required,
  requiredLabel,
  optionalLabel,
  helpText,
  error,
  disabled,
}: DateFieldProps) {
  const calendar = calendarOverride ?? calendarForLocale(locale);
  const isoValue = isoToDayNumber(value) !== null ? value : "";
  const [text, setText] = useState(() => (isoValue ? formatDateInput(isoValue, locale, calendar) : value));
  const [open, setOpen] = useState(false);
  const minDay = min ? isoToDayNumber(min) : null;
  const maxDay = max ? isoToDayNumber(max) : null;
  const selectedDay = isoValue ? isoToDayNumber(isoValue) : null;
  const [focusDay, setFocusDay] = useState<number>(() =>
    clampDay(selectedDay ?? isoToDayNumber(todayIso())!, minDay, maxDay),
  );
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  /** What typing last reported. That value keeps its text: day 2 is a whole date on the way to day 23. */
  const typed = useRef<string | null>(null);

  // Keep the text in step when the value changes from outside or the locale switches.
  useEffect(() => {
    if (typed.current === `${locale} ${calendar} ${value}`) return;
    typed.current = null;
    if (isoValue) setText(formatDateInput(isoValue, locale, calendar));
    else if (value === "") setText("");
  }, [isoValue, value, locale, calendar]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);

  // Opening near the bottom of the viewport must show the whole calendar, not only the focused
  // day: bring the popover into view first, then move focus without a second scroll jump.
  useEffect(() => {
    if (!open) return;
    popoverRef.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const button = gridRef.current?.querySelector<HTMLButtonElement>(`[data-day="${focusDay}"]`);
    button?.focus({ preventScroll: true });
  }, [open, focusDay]);

  const focusParts = fromDayNumber(calendar, focusDay);
  const months = useMemo(() => monthNames(locale, calendar), [locale, calendar]);
  const weekdays = useMemo(() => weekdayNames(locale, calendar), [locale, calendar]);
  const firstWeekday = weekStart(calendar);

  const years = useMemo(() => {
    const lowIso = min ?? dayNumberToIso(isoToDayNumber(todayIso())! - 365 * 120);
    const highIso = max ?? dayNumberToIso(isoToDayNumber(todayIso())! + 365 * 30);
    const low = fromDayNumber(calendar, isoToDayNumber(lowIso)!).year;
    const high = fromDayNumber(calendar, isoToDayNumber(highIso)!).year;
    return Array.from({ length: high - low + 1 }, (_, i) => high - i);
  }, [calendar, min, max]);

  const commitText = (raw: string) => {
    const next = typedDate(raw, calendar);
    typed.current = `${locale} ${calendar} ${next}`;
    onChange(next);
  };

  const pick = (day: number) => {
    const iso = dayNumberToIso(day);
    setText(formatDateInput(iso, locale, calendar));
    onChange(iso);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const moveTo = (year: number, month: number) => {
    const day = Math.min(focusParts.day, monthLength(calendar, year, month));
    setFocusDay(clampDay(toDayNumber(calendar, { year, month, day }), minDay, maxDay));
  };

  const shiftMonth = (delta: number) => {
    const index = focusParts.year * 12 + (focusParts.month - 1) + delta;
    moveTo(Math.floor(index / 12), (index % 12) + 1);
  };

  const rtl = (locale ?? "fa").startsWith("fa");
  const onGridKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const forward = rtl ? "ArrowLeft" : "ArrowRight";
    const back = rtl ? "ArrowRight" : "ArrowLeft";
    const offsetInWeek = (weekdayOf(focusDay) - firstWeekday + 7) % 7;
    const moves: Record<string, () => void> = {
      [forward]: () => setFocusDay(clampDay(focusDay + 1, minDay, maxDay)),
      [back]: () => setFocusDay(clampDay(focusDay - 1, minDay, maxDay)),
      ArrowDown: () => setFocusDay(clampDay(focusDay + 7, minDay, maxDay)),
      ArrowUp: () => setFocusDay(clampDay(focusDay - 7, minDay, maxDay)),
      Home: () => setFocusDay(clampDay(focusDay - offsetInWeek, minDay, maxDay)),
      End: () => setFocusDay(clampDay(focusDay + 6 - offsetInWeek, minDay, maxDay)),
      PageUp: () => (event.shiftKey ? moveTo(focusParts.year - 1, focusParts.month) : shiftMonth(-1)),
      PageDown: () => (event.shiftKey ? moveTo(focusParts.year + 1, focusParts.month) : shiftMonth(1)),
    };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      move();
    }
  };

  const onPopoverKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    }
  };

  const firstOfMonth = toDayNumber(calendar, { year: focusParts.year, month: focusParts.month, day: 1 });
  const lead = (weekdayOf(firstOfMonth) - firstWeekday + 7) % 7;
  const length = monthLength(calendar, focusParts.year, focusParts.month);
  const cells: (number | null)[] = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length }, (_, i) => firstOfMonth + i),
  ];
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks = Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
  const todayDay = isoToDayNumber(todayIso());
  const prevDisabled = minDay !== null && firstOfMonth <= minDay;
  const nextDisabled = maxDay !== null && firstOfMonth + length - 1 >= maxDay;

  const describedBy =
    [`${id}-format`, helpText ? `${id}-help` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") ||
    undefined;

  return (
    <div className={styles.field} ref={wrapRef}>
      <div className={styles.labelRow}>
        <label className={styles.label} htmlFor={id}>
          {label}
        </label>
        {required ? (
          <span className={styles.required}>{requiredLabel}</span>
        ) : optionalLabel ? (
          <span className={styles.required}>{optionalLabel}</span>
        ) : null}
      </div>
      <div className={pickerStyles.anchor}>
        <div className={styles.controlWrap}>
          <input
            id={id}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            dir="ltr"
            className={`${styles.input} ${styles.withTrailing} ${styles.ltr} ${error ? styles.invalid : ""}`}
            value={text}
            placeholder={labels.placeholder}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            required={required}
            disabled={disabled}
            onChange={(event) => {
              setText(event.target.value);
              commitText(event.target.value);
            }}
            onBlur={() => {
              const parsed = parseDateInput(text, calendar);
              if (parsed.kind === "valid") setText(formatDateInput(parsed.iso, locale, calendar));
            }}
          />
          <span className={styles.trailing}>
            <button
              ref={triggerRef}
              type="button"
              className={styles.iconButton}
              aria-label={labels.openCalendar}
              aria-haspopup="dialog"
              aria-expanded={open}
              aria-controls={open ? `${id}-calendar` : undefined}
              disabled={disabled}
              onClick={() => {
                setFocusDay(clampDay(selectedDay ?? isoToDayNumber(todayIso())!, minDay, maxDay));
                setOpen((v) => !v);
              }}
            >
              <Glyph d={CALENDAR} />
            </button>
          </span>
        </div>
        {open ? (
          <div
            id={`${id}-calendar`}
            ref={popoverRef}
            role="dialog"
            aria-modal="false"
            aria-labelledby={titleId}
            className={pickerStyles.popover}
            onKeyDown={onPopoverKey}
          >
            <div className={pickerStyles.header}>
              <button
                type="button"
                className={styles.iconButton}
                aria-label={labels.previousMonth}
                disabled={prevDisabled}
                onClick={() => shiftMonth(-1)}
              >
                <Glyph d={rtl ? CHEVRON_RIGHT : CHEVRON_LEFT} />
              </button>
              <div className={pickerStyles.selects}>
                <span id={titleId} className={pickerStyles.srOnly} aria-live="polite">
                  {`${months[focusParts.month - 1]} ${localizeDigits(String(focusParts.year), locale)}`}
                </span>
                <select
                  aria-label={labels.month}
                  className={`${pickerStyles.select} ${pickerStyles.monthSelect}`}
                  value={focusParts.month}
                  onChange={(event) => moveTo(focusParts.year, Number(event.target.value))}
                >
                  {months.map((name, i) => (
                    <option key={name} value={i + 1}>
                      {name}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={labels.year}
                  className={`${pickerStyles.select} ${pickerStyles.yearSelect}`}
                  value={focusParts.year}
                  onChange={(event) => moveTo(Number(event.target.value), focusParts.month)}
                >
                  {years.map((y) => (
                    <option key={y} value={y}>
                      {localizeDigits(String(y), locale)}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                className={styles.iconButton}
                aria-label={labels.nextMonth}
                disabled={nextDisabled}
                onClick={() => shiftMonth(1)}
              >
                <Glyph d={rtl ? CHEVRON_LEFT : CHEVRON_RIGHT} />
              </button>
            </div>
            <div role="grid" aria-labelledby={titleId} className={pickerStyles.grid} ref={gridRef} onKeyDown={onGridKey}>
              <div role="row" className={pickerStyles.week}>
                {weekdays.map((name, i) => (
                  <span key={`${name}-${i}`} role="columnheader" className={pickerStyles.weekday}>
                    {name}
                  </span>
                ))}
              </div>
              {weeks.map((week, w) => (
                <div role="row" key={w} className={pickerStyles.week}>
                  {week.map((day, i) =>
                    day === null ? (
                      <span key={`blank-${i}`} role="gridcell" className={pickerStyles.blank} />
                    ) : (
                      <span key={day} role="gridcell" aria-selected={day === selectedDay}>
                        <button
                          type="button"
                          data-day={day}
                          tabIndex={day === focusDay ? 0 : -1}
                          className={[
                            pickerStyles.day,
                            day === selectedDay ? pickerStyles.selected : "",
                            day === todayDay ? pickerStyles.today : "",
                          ].join(" ")}
                          aria-label={formatDateDisplay(dayNumberToIso(day), locale, calendar)}
                          aria-current={day === todayDay ? "date" : undefined}
                          disabled={(minDay !== null && day < minDay) || (maxDay !== null && day > maxDay)}
                          onClick={() => pick(day)}
                        >
                          {localizeDigits(String(fromDayNumber(calendar, day).day), locale)}
                        </button>
                      </span>
                    ),
                  )}
                </div>
              ))}
            </div>
            <div className={pickerStyles.footer}>
              <button
                type="button"
                className={pickerStyles.textButton}
                onClick={() => {
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
              >
                {labels.close}
              </button>
            </div>
          </div>
        ) : null}
      </div>
      <p id={`${id}-format`} className={styles.help}>
        {labels.format}
      </p>
      {helpText ? (
        <p id={`${id}-help`} className={styles.help}>
          {helpText}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
