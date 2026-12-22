import styles from "./Field.module.css";

type SharedProps = {
  id: string;
  label: string;
  required?: boolean;
  optionalLabel?: string;
  requiredLabel?: string;
  helpText?: string;
  error?: string;
  className?: string;
};

type TextFieldProps = SharedProps &
  Omit<React.InputHTMLAttributes<HTMLInputElement>, "id" | "className"> & {
    isolateLtr?: boolean;
  };

export function TextField({
  id,
  label,
  required,
  optionalLabel,
  requiredLabel,
  helpText,
  error,
  className,
  isolateLtr,
  ...inputProps
}: TextFieldProps) {
  const describedBy = [
    helpText ? `${id}-help` : null,
    error ? `${id}-error` : null,
  ]
    .filter(Boolean)
    .join(" ") || undefined;

  return (
    <div className={`${styles.field} ${className ?? ""}`}>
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
      <div className={styles.controlWrap}>
        <input
          id={id}
          className={`${styles.input} ${error ? styles.invalid : ""} ${
            isolateLtr ? styles.ltr : ""
          }`}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          required={required}
          {...inputProps}
        />
      </div>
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

type TextAreaProps = SharedProps &
  Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "id" | "className">;

export function TextAreaField({
  id,
  label,
  required,
  optionalLabel,
  requiredLabel,
  helpText,
  error,
  className,
  ...textareaProps
}: TextAreaProps) {
  const describedBy = [
    helpText ? `${id}-help` : null,
    error ? `${id}-error` : null,
  ]
    .filter(Boolean)
    .join(" ") || undefined;

  return (
    <div className={`${styles.field} ${className ?? ""}`}>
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
      <textarea
        id={id}
        className={`${styles.textarea} ${error ? styles.invalid : ""}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        required={required}
        {...textareaProps}
      />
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

type CheckboxProps = {
  id: string;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  error?: string;
  required?: boolean;
};

export function CheckboxField({
  id,
  label,
  checked,
  onChange,
  error,
  required,
}: CheckboxProps) {
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id} style={{ display: "flex", gap: "0.75rem" }}>
        <input
          id={id}
          type="checkbox"
          checked={checked}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(event) => onChange(event.target.checked)}
          style={{ width: "1.25rem", height: "1.25rem", marginBlockStart: "0.3rem" }}
        />
        <span>{label}</span>
      </label>
      {error ? (
        <p id={`${id}-error`} className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

type SelectFieldProps = SharedProps &
  Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "id" | "className"> & {
    options: ReadonlyArray<{ value: string; label: string }>;
    placeholder: string;
  };

/** Labelled native select with the same help, error and required semantics as TextField. */
export function SelectField({
  id,
  label,
  required,
  optionalLabel,
  requiredLabel,
  helpText,
  error,
  className,
  options,
  placeholder,
  ...selectProps
}: SelectFieldProps) {
  const describedBy = [
    helpText ? `${id}-help` : null,
    error ? `${id}-error` : null,
  ]
    .filter(Boolean)
    .join(" ") || undefined;

  return (
    <div className={`${styles.field} ${className ?? ""}`}>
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
      <select
        id={id}
        className={`${styles.select} ${error ? styles.invalid : ""}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        required={required}
        {...selectProps}
      >
        <option value="">{placeholder}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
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
