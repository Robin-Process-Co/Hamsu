import {
  useId,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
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
      <label className={props.hideLabel ? "visually-hidden" : styles.label} htmlFor={props.htmlFor}>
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

/** Write-only secret field. The stored value is never placed in the input. */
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
  const [visible, setVisible] = useState(false);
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
          type={visible ? "text" : "password"}
          autoComplete="new-password"
          {...rest}
        />
        <button
          type="button"
          className={styles.secretToggle}
          aria-pressed={visible}
          aria-controls={inputId}
          onClick={() => setVisible((current) => !current)}
        >
          {visible ? "پنهان کردن" : "نمایش"}
          <span className="visually-hidden"> {label}</span>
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
