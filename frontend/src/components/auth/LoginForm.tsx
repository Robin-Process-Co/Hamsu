import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { useTranslation } from "next-i18next";
import {
  completeLoginOtp,
  isAuthIntegrationError,
  resendAuthOtp,
  startLogin,
} from "@/lib/auth/api";
import {
  OTP_RESEND_INTERVAL_SECONDS,
  isOtpFormatValid,
} from "@/lib/auth/password";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { OtpField } from "@/components/ui/OtpField";
import { PasswordField } from "@/components/ui/PasswordField";
import { TextField } from "@/components/ui/TextField";

type Step = "credentials" | "otp";

export function LoginForm() {
  const { t } = useTranslation(["auth", "common"]);
  const [step, setStep] = useState<Step>("credentials");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [resendSeconds, setResendSeconds] = useState(0);

  useEffect(() => {
    if (resendSeconds <= 0) return;
    const timer = window.setTimeout(
      () => setResendSeconds((value) => Math.max(0, value - 1)),
      1000,
    );
    return () => window.clearTimeout(timer);
  }, [resendSeconds]);

  function clearErrors() {
    setFieldErrors({});
    setFormError(null);
  }

  async function onSubmitCredentials(event: FormEvent) {
    event.preventDefault();
    clearErrors();
    const nextErrors: Record<string, string> = {};
    if (!email.trim()) nextErrors.email = t("auth:fieldRequired");
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      nextErrors.email = t("auth:emailInvalid");
    }
    if (!password) nextErrors.password = t("auth:fieldRequired");
    if (Object.keys(nextErrors).length) {
      setFieldErrors(nextErrors);
      return;
    }

    setSubmitting(true);
    try {
      const result = await startLogin({
        email: email.trim(),
        password,
      });
      setChallengeId(result.challengeId);
      setStep("otp");
      setResendSeconds(OTP_RESEND_INTERVAL_SECONDS);
    } catch (error) {
      if (isAuthIntegrationError(error)) {
        setFormError(t("common:serviceUnavailable"));
      } else {
        setFormError(t("common:serviceUnavailable"));
      }
      // Preserve email/password after recoverable failure.
    } finally {
      setSubmitting(false);
    }
  }

  async function onSubmitOtp(event: FormEvent) {
    event.preventDefault();
    clearErrors();
    if (!challengeId) {
      setFormError(t("common:serviceUnavailable"));
      return;
    }
    if (!isOtpFormatValid(otp)) {
      setFieldErrors({ otp: t("auth:otpInvalid") });
      return;
    }
    setSubmitting(true);
    try {
      await completeLoginOtp({ challengeId, code: otp });
      // Success path reserved for connected identity-service — never simulated.
    } catch (error) {
      if (isAuthIntegrationError(error)) {
        setFormError(t("common:serviceUnavailable"));
      } else {
        setFormError(t("common:serviceUnavailable"));
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function onResend() {
    if (!challengeId || resendSeconds > 0) return;
    clearErrors();
    setSubmitting(true);
    try {
      await resendAuthOtp({ challengeId });
      setResendSeconds(OTP_RESEND_INTERVAL_SECONDS);
    } catch {
      setFormError(t("common:serviceUnavailable"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      {formError ? (
        <Alert tone="error" title={t("common:integrationGapTitle")}>
          {formError}
        </Alert>
      ) : null}

      {step === "credentials" ? (
        <form onSubmit={onSubmitCredentials} noValidate>
          <div style={{ display: "grid", gap: "1rem" }}>
            <TextField
              id="login-email"
              name="email"
              label={t("auth:email")}
              type="email"
              inputMode="email"
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
              requiredLabel={t("common:required")}
              error={fieldErrors.email}
              isolateLtr
            />
            <PasswordField
              id="login-password"
              name="password"
              label={t("auth:password")}
              value={password}
              onChange={setPassword}
              required
              requiredLabel={t("common:required")}
              error={fieldErrors.password}
              autoComplete="current-password"
            />
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "0.75rem",
                justifyContent: "space-between",
              }}
            >
              <Link href="/auth/recover/password">{t("auth:forgotPassword")}</Link>
              <Link href="/auth/recover/username">{t("auth:forgotUsername")}</Link>
            </div>
            <Button type="submit" block loading={submitting}>
              {submitting ? t("auth:signingIn") : t("auth:signIn")}
            </Button>
          </div>
        </form>
      ) : (
        <form onSubmit={onSubmitOtp} noValidate>
          <div style={{ display: "grid", gap: "1rem" }}>
            <Alert tone="info">{t("auth:stepOtp")}</Alert>
            <OtpField
              id="login-otp"
              label={t("auth:otp")}
              value={otp}
              onChange={setOtp}
              required
              requiredLabel={t("common:required")}
              helpText={`${t("auth:otpHelp")} ${t("auth:otpPasteHint")}`}
              error={fieldErrors.otp}
            />
            <Button type="submit" block loading={submitting}>
              {submitting ? t("auth:verifying") : t("auth:verifyCode")}
            </Button>
            <Button
              type="button"
              variant="secondary"
              block
              disabled={submitting || resendSeconds > 0}
              onClick={onResend}
            >
              {resendSeconds > 0
                ? t("auth:resendAvailableIn", { seconds: resendSeconds })
                : t("auth:resendCode")}
            </Button>
            <Button
              type="button"
              variant="tertiary"
              onClick={() => {
                setStep("credentials");
                setOtp("");
                setChallengeId(null);
                clearErrors();
              }}
            >
              {t("common:back")}
            </Button>
          </div>
        </form>
      )}
    </>
  );
}
