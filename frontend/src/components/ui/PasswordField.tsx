import { useState } from "react";
import { useTranslation } from "next-i18next/pages";
import {
  IconVisibility,
  IconVisibilityOff,
} from "@/components/icons/MaterialIcon";
import styles from "./Field.module.css";

type PasswordFieldProps = {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  requiredLabel?: string;
  helpText?: string;
  error?: string;
  autoComplete?: string;
  name?: string;
  disabled?: boolean;
};

export function PasswordField({
  id,
  label,
  value,
  onChange,
  required,
  requiredLabel,
  helpText,
  error,
  autoComplete = "current-password",
  name,
  disabled,
}: PasswordFieldProps) {
  const { t } = useTranslation("common");
  const [visible, setVisible] = useState(false);
  const describedBy = [
    helpText ? `${id}-help` : null,
    error ? `${id}-error` : null,
  ]
    .filter(Boolean)
    .join(" ") || undefined;

  return (
    <div className={styles.field}>
      <div className={styles.labelRow}>
        <label className={styles.label} htmlFor={id}>
          {label}
        </label>
        {required ? (
          <span className={styles.required}>{requiredLabel}</span>
        ) : null}
      </div>
      <div className={styles.controlWrap}>
        <input
          id={id}
          name={name}
          type={visible ? "text" : "password"}
          dir="ltr"
          className={`${styles.input} ${styles.withTrailing} ${styles.ltr} ${
            error ? styles.invalid : ""
          }`}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          autoComplete={autoComplete}
          required={required}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          spellCheck={false}
        />
        <span className={styles.trailing}>
          <button
            type="button"
            className={styles.iconButton}
            onClick={() => setVisible((current) => !current)}
            aria-pressed={visible}
            aria-label={visible ? t("hidePassword") : t("showPassword")}
          >
            {visible ? <IconVisibilityOff /> : <IconVisibility />}
          </button>
        </span>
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
