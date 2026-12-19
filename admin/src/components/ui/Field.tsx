import { useState, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";
import styles from "./Field.module.css";

type CommonProps = {
  label: string;
  hint?: string;
  error?: string | null;
  children?: ReactNode;
};

export function Field(props: CommonProps & { htmlFor?: string }) {
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={props.htmlFor}>
        {props.label}
      </label>
      {props.children}
      {props.hint ? <p className={styles.hint}>{props.hint}</p> : null}
      {props.error ? (
        <p className={styles.error} role="alert">
          {props.error}
        </p>
      ) : null}
    </div>
  );
}

export function TextInput(
  props: InputHTMLAttributes<HTMLInputElement> & {
    label: string;
    hint?: string;
    error?: string | null;
    ltr?: boolean;
  },
) {
  const { label, hint, error, ltr, id, className, ...rest } = props;
  const inputId = id || `field-${label.replace(/\s+/g, "-")}`;
  return (
    <Field label={label} htmlFor={inputId} hint={hint} error={error}>
      <input
        id={inputId}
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
  },
) {
  const { label, hint, error, id, className, ...rest } = props;
  const inputId = id || `field-${label.replace(/\s+/g, "-")}`;
  const [visible, setVisible] = useState(false);
  return (
    <Field label={label} htmlFor={inputId} hint={hint} error={error}>
      <div className={styles.secretWrap}>
        <input
          id={inputId}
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
  },
) {
  const { label, hint, error, id, className, ...rest } = props;
  const inputId = id || `field-${label.replace(/\s+/g, "-")}`;
  return (
    <Field label={label} htmlFor={inputId} hint={hint} error={error}>
      <textarea
        id={inputId}
        className={[styles.control, className || ""].filter(Boolean).join(" ")}
        {...rest}
      />
    </Field>
  );
}
