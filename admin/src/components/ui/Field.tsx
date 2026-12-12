import type { InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from "react";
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
