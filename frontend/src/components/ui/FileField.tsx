import fieldStyles from "./Field.module.css";
import styles from "./FileField.module.css";

/** Visible words of {@link FileField}; the browser's own button and empty text are not shown. */
export type FileFieldLabels = {
  /** Button text before a file is chosen. */
  choose: string;
  /** Button text once a file is chosen. */
  change: string;
  /** Status text while no file is chosen. */
  empty: string;
};

type FileFieldProps = {
  id: string;
  label: string;
  labels: FileFieldLabels;
  /** The file the page currently holds; the status line shows its name. */
  file: File | null;
  onChange: (file: File | null) => void;
  accept?: string;
  capture?: "user" | "environment";
  required?: boolean;
  requiredLabel?: string;
  optionalLabel?: string;
  helpText?: string;
  error?: string;
  disabled?: boolean;
};

/**
 * File input with localized button and status text.
 *
 * The native `<input type="file">` stays in the page, focusable and operable by keyboard,
 * screen readers and the system picker (including `capture` on phones); it is only visually
 * hidden. Its accessible name is the field label and its description is the status line,
 * help and error, so assistive technology hears the localized words, not the browser's.
 */
export function FileField({
  id,
  label,
  labels,
  file,
  onChange,
  accept,
  capture,
  required,
  requiredLabel,
  optionalLabel,
  helpText,
  error,
  disabled,
}: FileFieldProps) {
  const describedBy = [`${id}-status`, helpText ? `${id}-help` : null, error ? `${id}-error` : null]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={fieldStyles.field}>
      <div className={fieldStyles.labelRow}>
        <label id={`${id}-label`} className={fieldStyles.label} htmlFor={id}>
          {label}
        </label>
        {required ? (
          <span className={fieldStyles.required}>{requiredLabel}</span>
        ) : optionalLabel ? (
          <span className={fieldStyles.required}>{optionalLabel}</span>
        ) : null}
      </div>
      <div className={`${styles.control} ${error ? styles.invalid : ""} ${disabled ? styles.disabled : ""}`}>
        <input
          id={id}
          type="file"
          className={styles.native}
          accept={accept}
          capture={capture}
          required={required}
          disabled={disabled}
          aria-labelledby={`${id}-label`}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          onChange={(event) => onChange(event.target.files?.[0] ?? null)}
        />
        <label htmlFor={id} className={styles.button} aria-hidden="true">
          {file ? labels.change : labels.choose}
        </label>
        <span id={`${id}-status`} className={file ? styles.fileName : styles.empty}>
          {file ? <bdi>{file.name}</bdi> : labels.empty}
        </span>
      </div>
      {helpText ? (
        <p id={`${id}-help`} className={fieldStyles.help}>
          {helpText}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className={fieldStyles.error} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** FileField labels from the `common` namespace (`file.*`). */
export function fileFieldLabels(t: (key: string) => string): FileFieldLabels {
  return { choose: t("common:file.choose"), change: t("common:file.change"), empty: t("common:file.empty") };
}
