import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import {
  dayNumberToIso, formatDateDisplay, formatDateInput, fromDayNumber, isoToDayNumber, localizeDigits, monthLength, monthNames,
  toDayNumber, todayIso, weekdayNames, weekdayOf, weekStart,
} from "../../lib/date/calendar";
import { parseTimeInput, typedDay } from "../../lib/date-input";
import styles from "./DateField.module.css";
import { Field, TextInput, type Requirement } from "./Field";
import fieldStyles from "./Field.module.css";

const LOCALE = "fa";
const CALENDAR = "jalali";
const YEARS_BACK = 120;
const YEARS_AHEAD = 30;

const today = (): number => isoToDayNumber(todayIso())!;
/** The text of a value: a real day in Persian digits, anything else as it was typed. */
const textOf = (value: string): string => (isoToDayNumber(value) === null ? value : formatDateInput(value, LOCALE, CALENDAR));

function Glyph({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={d} />
    </svg>
  );
}

/** The days of one month. Arrow keys move by day and week, Page Up and Down by month, with Shift by year. */
function Calendar({ id, selected, onPick, onClose }: { id: string; selected: number | null; onPick: (day: number) => void; onClose: () => void }) {
  const [focusDay, setFocusDay] = useState(() => selected ?? today());
  const box = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  /** The month and year choices keep the focus while they are used; only the keys of the grid move it. */
  const moved = useRef(true);
  const title = useId();

  // The whole calendar comes into view before a day takes the focus. In braces: newer browsers return a promise here, which
  // React would call as the clean-up of the effect, and the page would be lost when the calendar closes.
  useEffect(() => { box.current?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, []);
  useEffect(() => {
    if (moved.current) grid.current?.querySelector<HTMLButtonElement>(`[data-day="${focusDay}"]`)?.focus({ preventScroll: true });
    moved.current = false;
  }, [focusDay]);

  const shown = fromDayNumber(CALENDAR, focusDay);
  const months = monthNames(LOCALE, CALENDAR);
  const year = fromDayNumber(CALENDAR, today()).year;
  const first = Math.min(shown.year, year - YEARS_BACK);
  const last = Math.max(shown.year, year + YEARS_AHEAD);
  const years = Array.from({ length: last - first + 1 }, (_, i) => last - i);
  const moveTo = (toYear: number, month: number) =>
    setFocusDay(toDayNumber(CALENDAR, { year: toYear, month, day: Math.min(shown.day, monthLength(CALENDAR, toYear, month)) }));
  const shiftMonth = (by: number) => {
    const index = shown.year * 12 + shown.month - 1 + by;
    moveTo(Math.floor(index / 12), (index % 12) + 1);
  };

  const inWeek = (weekdayOf(focusDay) - weekStart(CALENDAR) + 7) % 7;
  function onGridKey(event: KeyboardEvent) {
    const moves: Record<string, () => void> = {
      ArrowLeft: () => setFocusDay(focusDay + 1),
      ArrowRight: () => setFocusDay(focusDay - 1),
      ArrowDown: () => setFocusDay(focusDay + 7),
      ArrowUp: () => setFocusDay(focusDay - 7),
      Home: () => setFocusDay(focusDay - inWeek),
      End: () => setFocusDay(focusDay + 6 - inWeek),
      PageUp: () => shiftMonth(event.shiftKey ? -12 : -1),
      PageDown: () => shiftMonth(event.shiftKey ? 12 : 1),
      // Chosen here and not by the click that follows: the rest of the key press may not reach the button that gets the focus.
      Enter: () => onPick(focusDay),
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    moved.current = true;
    move();
  }

  const start = toDayNumber(CALENDAR, { year: shown.year, month: shown.month, day: 1 });
  const lead = (weekdayOf(start) - weekStart(CALENDAR) + 7) % 7;
  const length = monthLength(CALENDAR, shown.year, shown.month);
  const weeks = Array.from({ length: Math.ceil((lead + length) / 7) }, (_, week) =>
    Array.from({ length: 7 }, (_, at) => {
      const day = week * 7 + at - lead;
      return day >= 0 && day < length ? start + day : null;
    }));

  return (
    <div
      id={id} ref={box} role="dialog" aria-modal="false" aria-labelledby={title} className={styles.calendar}
      onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); } }}
    >
      <div className={styles.header}>
        <button type="button" className={styles.icon} aria-label="ماه قبل" onClick={() => shiftMonth(-1)}><Glyph d="m10 6 6 6-6 6" /></button>
        <span id={title} className="visually-hidden" aria-live="polite">{`${months[shown.month - 1]} ${localizeDigits(String(shown.year), LOCALE)}`}</span>
        <select aria-label="ماه" className={`${fieldStyles.control} ${styles.choice}`} value={shown.month} onChange={(event) => moveTo(shown.year, Number(event.target.value))}>
          {months.map((name, at) => <option key={name} value={at + 1}>{name}</option>)}
        </select>
        <select aria-label="سال" className={`${fieldStyles.control} ${styles.choice}`} value={shown.year} onChange={(event) => moveTo(Number(event.target.value), shown.month)}>
          {years.map((value) => <option key={value} value={value}>{localizeDigits(String(value), LOCALE)}</option>)}
        </select>
        <button type="button" className={styles.icon} aria-label="ماه بعد" onClick={() => shiftMonth(1)}><Glyph d="m14 6-6 6 6 6" /></button>
      </div>
      <div role="grid" aria-labelledby={title} ref={grid} onKeyDown={onGridKey}>
        <div role="row" className={styles.week}>
          {weekdayNames(LOCALE, CALENDAR).map((name, at) => <span key={at} role="columnheader" className={styles.weekday}>{name}</span>)}
        </div>
        {weeks.map((week, row) => (
          <div key={row} role="row" className={styles.week}>
            {week.map((day, at) => (day === null ? <span key={at} role="gridcell" /> : (
              <span key={at} role="gridcell" aria-selected={day === selected}>
                <button
                  type="button" data-day={day} tabIndex={day === focusDay ? 0 : -1} className={styles.day}
                  aria-label={formatDateDisplay(dayNumberToIso(day), LOCALE, CALENDAR)} aria-current={day === today() ? "date" : undefined}
                  onClick={() => onPick(day)}
                >
                  {localizeDigits(String(day - start + 1), LOCALE)}
                </button>
              </span>
            )))}
          </div>
        ))}
      </div>
      <button type="button" className={styles.close} onClick={onClose}>بستن تقویم</button>
    </div>
  );
}

/**
 * Entry of a day in the Jalali calendar (design-system.md §11.5). The value is the ISO day `YYYY-MM-DD`, empty,
 * or the typed text, which `typedDay` never gives in the form of an ISO day; `isDay` tells them apart.
 */
export function DateField(props: {
  id?: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  error?: string | null;
  requirement?: Requirement;
  disabled?: boolean;
}) {
  const { value, onChange, error, disabled } = props;
  const generated = useId();
  const id = props.id ?? `date-${generated.replace(/:/g, "")}`;
  const [text, setText] = useState(() => textOf(value));
  // Only a value that comes from outside rewrites the text: day 2 is a whole date on the way to day 29.
  const [known, setKnown] = useState(value);
  if (value !== known) {
    setKnown(value);
    setText(textOf(value));
  }
  const [open, setOpen] = useState(false);
  if (open && disabled) setOpen(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  /** Closed from inside the calendar: the focus goes back to its button once the calendar has left the page. */
  const returns = useRef(false);

  useEffect(() => {
    if (!open && returns.current) trigger.current?.focus();
    returns.current = false;
  }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const outside = (event: PointerEvent) => { if (!wrap.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  function write(next: string, shown: string) {
    setText(shown);
    setKnown(next);
    onChange(next);
  }
  function close() {
    returns.current = true;
    setOpen(false);
  }

  const format = "سال/ماه/روز به تقویم شمسی، مانند ۱۴۰۵/۰۹/۲۹.";
  return (
    <Field label={props.label} htmlFor={id} hint={props.hint ? `${format} ${props.hint}` : format} error={error} requirement={props.requirement}>
      <div
        ref={wrap} className={styles.wrap}
        // Leaving with the Tab key closes the calendar, which would otherwise cover the next field.
        onBlur={(event) => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
      >
        <input
          id={id} type="text" inputMode="numeric" autoComplete="off" dir="ltr" className={`${fieldStyles.control} ${styles.input} ltr-isolate`}
          value={text} disabled={disabled} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-hint ${id}-error` : `${id}-hint`}
          onChange={(event) => write(typedDay(event.target.value), event.target.value)}
          onBlur={() => setText(textOf(value))}
        />
        <button
          ref={trigger} type="button" className={`${styles.icon} ${styles.trigger}`} aria-label="باز کردن تقویم" aria-describedby={`${id}-label`} aria-haspopup="dialog"
          aria-expanded={open} aria-controls={open ? `${id}-calendar` : undefined} disabled={disabled} onClick={() => setOpen(!open)}
        >
          <Glyph d="M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" />
        </button>
        {open ? (
          <Calendar
            id={`${id}-calendar`} selected={isoToDayNumber(value)} onClose={close}
            onPick={(day) => { const iso = dayNumberToIso(day); write(iso, textOf(iso)); close(); }}
          />
        ) : null}
      </div>
    </Field>
  );
}

/** Entry of a time of the day in 24 hours, Tehran time. The value is the text as typed; `parseTimeInput` reads it. */
export function TimeField(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
  requirement?: Requirement;
  disabled?: boolean;
}) {
  const { value, onChange, ...rest } = props;
  return (
    <TextInput
      {...rest} ltr inputMode="text" autoComplete="off" maxLength={8} hint="ساعت:دقیقه، ۲۴ساعته و به وقت تهران، مانند ۰۹:۱۵." value={value}
      onChange={(event) => onChange(event.target.value)}
      onBlur={() => { const time = parseTimeInput(value); if (time) onChange(localizeDigits(time, LOCALE)); }}
    />
  );
}
