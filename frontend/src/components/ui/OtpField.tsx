import { OTP_DIGIT_COUNT } from "@/lib/auth/password";
import { normalizeOtpDigits } from "@/lib/auth/otpInput";
import styles from "./Field.module.css";

type OtpFieldProps = {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  requiredLabel?: string;
  helpText?: string;
  error?: string;
  disabled?: boolean;
  autoComplete?: string;
};

function normalizeOtp(raw: string): string {
  return normalizeOtpDigits(raw, OTP_DIGIT_COUNT);
}

export function OtpField({
  id,
  label,
  value,
  onChange,
  required,
  requiredLabel,
  helpText,
  error,
  disabled,
  autoComplete = "one-time-code",
}: OtpFieldProps) {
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
      <input
        id={id}
        name={id}
        type="text"
        inputMode="numeric"
        dir="ltr"
        autoComplete={autoComplete}
        maxLength={OTP_DIGIT_COUNT}
        className={`${styles.input} ${styles.ltr} ${styles.otp} ${error ? styles.invalid : ""}`}
        value={value}
        onChange={(event) => onChange(normalizeOtp(event.target.value))}
        onPaste={(event) => {
          event.preventDefault();
          const text = event.clipboardData.getData("text");
          onChange(normalizeOtp(text));
        }}
        required={required}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        spellCheck={false}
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
