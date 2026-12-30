import {
  useContext,
  useEffect,
  useId,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { TabOpen } from "./Tabs";
import styles from "./Field.module.css";

/** How a field's necessity is shown next to its label (admin-design-system.md §2.4). */
export type Requirement = "required" | "optional" | "conditional";

const REQUIREMENT_TEXT: Record<Requirement, string> = {
  required: "الزامی",
  optional: "اختیاری",
  conditional: "در صورت نیاز",
};

type CommonProps = {
  label: string;
  /** The label is only read out: for a field whose button or place already names it. */
  hideLabel?: boolean;
  hint?: string;
  error?: string | null;
  requirement?: Requirement;
  children?: ReactNode;
};

function describedBy(id: string, hint?: string, error?: string | null): string | undefined {
  const ids = [hint ? `${id}-hint` : "", error ? `${id}-error` : ""].filter(Boolean);
  return ids.length ? ids.join(" ") : undefined;
}

export function Field(props: CommonProps & { htmlFor?: string }) {
  return (
    <div className={styles.field}>
      <label id={props.htmlFor ? `${props.htmlFor}-label` : undefined} className={props.hideLabel ? "visually-hidden" : styles.label} htmlFor={props.htmlFor}>
        {props.label}
        {props.requirement ? (
          <span className={styles.requirement} data-requirement={props.requirement}>
            {REQUIREMENT_TEXT[props.requirement]}
          </span>
        ) : null}
      </label>
      {props.children}
      {props.hint ? (
        <p className={styles.hint} id={props.htmlFor ? `${props.htmlFor}-hint` : undefined}>
          {props.hint}
        </p>
      ) : null}
      {props.error ? (
        <p className={styles.error} id={props.htmlFor ? `${props.htmlFor}-error` : undefined} role="alert">
          {props.error}
        </p>
      ) : null}
    </div>
  );
}

/** Two-column field layout that collapses to one column on narrow panels. */
export function FieldGrid(props: { children: ReactNode }) {
  return <div className={styles.grid}>{props.children}</div>;
}

function useFieldId(id: string | undefined): string {
  const generated = useId();
  return id || `field-${generated.replace(/:/g, "")}`;
}

export function TextInput(
  props: InputHTMLAttributes<HTMLInputElement> & {
    label: string;
    hint?: string;
    error?: string | null;
    ltr?: boolean;
    requirement?: Requirement;
    hideLabel?: boolean;
  },
) {
  const { label, hint, error, ltr, id, className, requirement, hideLabel, ...rest } = props;
  const inputId = useFieldId(id);
  return (
    <Field label={label} hideLabel={hideLabel} htmlFor={inputId} hint={hint} error={error} requirement={requirement}>
      <input
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(inputId, hint, error)}
        className={[styles.control, ltr ? "ltr-isolate" : "", className || ""]
          .filter(Boolean)
          .join(" ")}
        dir={ltr ? "ltr" : undefined}
        {...rest}
      />
    </Field>
  );
}

/** An open eye, or a crossed one while the text is shown. */
function EyeIcon({ crossed }: { crossed: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.75" />
      {crossed ? <path d="M4 4l16 16" /> : null}
    </svg>
  );
}

/**
 * Field for every password, key and token. Write-only: a stored value is never placed in the input.
 * The text is hidden until its eye button is used, and hidden again when a form is sent, the page is
 * left, another tab is opened or the field closes.
 */
export function SecretInput(
  props: Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
    label: string;
    hint?: string;
    error?: string | null;
    requirement?: Requirement;
  },
) {
  const { label, hint, error, id, className, requirement, ...rest } = props;
  const inputId = useFieldId(id);
  const [shown, setShown] = useState(false);
  const tabOpen = useContext(TabOpen);
  const closed = Boolean(rest.disabled) || !tabOpen;
  if (shown && closed) setShown(false);
  const visible = shown && !closed;
  useEffect(() => {
    if (!shown) return undefined;
    const hide = () => setShown(false);
    // Capture: also for a form that handles its own submission. `pagehide` covers a page kept for Back.
    document.addEventListener("submit", hide, true);
    window.addEventListener("pagehide", hide);
    return () => {
      document.removeEventListener("submit", hide, true);
      window.removeEventListener("pagehide", hide);
    };
  }, [shown]);
  const action = visible ? "پنهان کردن" : "نمایش";
  return (
    <Field label={label} htmlFor={inputId} hint={hint} error={error} requirement={requirement}>
      <div className={styles.secretWrap}>
        <input
          id={inputId}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(inputId, hint, error)}
          className={[styles.control, styles.secretControl, "ltr-isolate", className || ""]
            .filter(Boolean)
            .join(" ")}
          dir="ltr"
          autoComplete="new-password"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          {...rest}
          type={visible ? "text" : "password"}
        />
        <button
          type="button"
          className={styles.secretToggle}
          title={action}
          aria-controls={inputId}
          aria-describedby={`${inputId}-label`}
          disabled={rest.disabled}
          onClick={() => setShown(!visible)}
        >
          <EyeIcon crossed={visible} />
          <span className="visually-hidden">{action}</span>
        </button>
      </div>
    </Field>
  );
}

export function TextArea(
  props: TextareaHTMLAttributes<HTMLTextAreaElement> & {
    label: string;
    hint?: string;
    error?: string | null;
    requirement?: Requirement;
  },
) {
  const { label, hint, error, id, className, requirement, ...rest } = props;
  const inputId = useFieldId(id);
  return (
    <Field label={label} htmlFor={inputId} hint={hint} error={error} requirement={requirement}>
      <textarea
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(inputId, hint, error)}
        className={[styles.control, className || ""].filter(Boolean).join(" ")}
        {...rest}
      />
    </Field>
  );
}

export function SelectInput(
  props: SelectHTMLAttributes<HTMLSelectElement> & {
    label: string;
    hint?: string;
    error?: string | null;
    requirement?: Requirement;
  },
) {
  const { label, hint, error, id, className, requirement, children, ...rest } = props;
  const inputId = useFieldId(id);
  return (
    <Field label={label} htmlFor={inputId} hint={hint} error={error} requirement={requirement}>
      <select
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(inputId, hint, error)}
        className={[styles.control, styles.select, className || ""].filter(Boolean).join(" ")}
        {...rest}
      >
        {children}
      </select>
    </Field>
  );
}
