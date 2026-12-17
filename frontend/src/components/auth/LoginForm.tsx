import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { Formik, Form } from "formik";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next/pages";
import {
  completeLoginOtp,
  isAuthIntegrationError,
  resendAuthOtp,
  startLogin,
} from "@/lib/auth/api";
import { OTP_RESEND_INTERVAL_SECONDS } from "@/lib/auth/password";
import { saveSession } from "@/lib/auth/session";
import {
  loginCredentialsSchema,
  otpSchema,
  zodToFieldErrors,
} from "@/lib/validation/authSchemas";
import {
  browserIsSecurePasswordContext,
  SecurePasswordGate,
} from "@/components/auth/SecurePasswordGate";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { OtpField } from "@/components/ui/OtpField";
import { PasswordField } from "@/components/ui/PasswordField";
import { TextField } from "@/components/ui/TextField";

type Step = "credentials" | "otp";

/**
 * Ordinary sign-in: email + password (Zod/Formik) then six-digit OTP challenge.
 * Uses Navy/Teal auth shell; never fabricates session success.
 */
export function LoginForm() {
  const { t } = useTranslation(["auth", "common"]);
  const router = useRouter();
  const [step, setStep] = useState<Step>("credentials");
  const [otp, setOtp] = useState("");
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [otpError, setOtpError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [resendSeconds, setResendSeconds] = useState(0);
  const [savedEmail, setSavedEmail] = useState("");

  useEffect(() => {
    if (resendSeconds <= 0) return;
    const timer = window.setTimeout(
      () => setResendSeconds((value) => Math.max(0, value - 1)),
      1000,
    );
    return () => window.clearTimeout(timer);
  }, [resendSeconds]);

  function mapErrorMessage(error: unknown): string {
    if (!isAuthIntegrationError(error)) return t("common:serviceUnavailable");
    if (error.code === "AUTH_SERVICE_UNAVAILABLE") return t("common:serviceUnavailable");
    if (error.code === "SECURE_CHANNEL_REQUIRED") return t("auth:secureChannelRequiredBody");
    if (error.code === "INVALID_CREDENTIALS") return t("auth:invalidCredentials");
    if (error.code === "CHALLENGE_RESTRICTED") return t("auth:otpRestricted");
    if (error.code === "RATE_LIMITED") return t("auth:otpRateLimited");
    if (error.code === "VALIDATION") {
      const msg = (error.message || "").toLowerCase();
      if (msg.includes("expired")) return t("auth:otpExpired");
      if (msg.includes("invalid code") || msg.includes("challenge invalid")) {
        return t("auth:otpIncorrect");
      }
      return t("auth:invalidCredentials");
    }
    return t("common:serviceUnavailable");
  }

  async function onSubmitOtp(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    setOtpError(null);
    if (!challengeId) {
      setFormError(t("common:serviceUnavailable"));
      return;
    }
    const parsed = otpSchema.safeParse(otp);
    if (!parsed.success) {
      setOtpError(t(`auth:${parsed.error.issues[0]?.message ?? "otpInvalid"}`));
      return;
    }
    setSubmitting(true);
    try {
      const result = await completeLoginOtp({ challengeId, code: otp });
      if (!result.sessionId || !result.userAccountId) {
        setFormError(t("common:serviceUnavailable"));
        return;
      }
      saveSession({
        sessionId: result.sessionId,
        userAccountId: result.userAccountId,
        accessToken: result.tokens?.accessToken ?? null,
        refreshToken: result.tokens?.refreshToken ?? null,
      });
      await router.push("/dashboard");
    } catch (error) {
      setFormError(mapErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  }

  async function onResend() {
    if (!challengeId || resendSeconds > 0) return;
    setFormError(null);
    setSubmitting(true);
    try {
      const next = await resendAuthOtp({ challengeId });
      setChallengeId(next.challengeId);
      setResendSeconds(OTP_RESEND_INTERVAL_SECONDS);
    } catch (error) {
      setFormError(mapErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      {formError ? (
        <Alert tone="error" title={t("auth:loginErrorTitle")}>
          {formError}
        </Alert>
      ) : null}

      {step === "credentials" ? (
        <SecurePasswordGate
          insecure={
            <Alert tone="info" title={t("auth:secureChannelRequiredTitle")}>
              {t("auth:secureChannelRequiredBody")}
            </Alert>
          }
        >
        <Formik
          initialValues={{ email: savedEmail, password: "" }}
          validate={(values) => {
            const result = loginCredentialsSchema.safeParse(values);
            if (result.success) return {};
            const keys = zodToFieldErrors(result.error);
            const out: Record<string, string> = {};
            for (const [k, msg] of Object.entries(keys)) {
              out[k] = t(`auth:${msg}`);
            }
            return out;
          }}
          onSubmit={async (values, helpers) => {
            if (!browserIsSecurePasswordContext()) {
              setFormError(t("auth:secureChannelRequiredBody"));
              return;
            }
            setFormError(null);
            setSubmitting(true);
            try {
              const result = await startLogin({
                email: values.email.trim(),
                password: values.password,
              });
              setSavedEmail(values.email.trim());
              setChallengeId(result.challengeId);
              setStep("otp");
              setResendSeconds(OTP_RESEND_INTERVAL_SECONDS);
            } catch (error) {
              setFormError(mapErrorMessage(error));
              helpers.setFieldValue("password", values.password, false);
            } finally {
              setSubmitting(false);
            }
          }}
        >
          {({
            values,
            errors,
            touched,
            handleChange,
            handleBlur,
            setFieldValue,
            setFieldTouched,
            isSubmitting,
          }) => (
            <Form noValidate>
              <div style={{ display: "grid", gap: "1rem" }}>
                <TextField
                  id="login-email"
                  name="email"
                  label={t("auth:email")}
                  type="email"
                  inputMode="email"
                  autoComplete="username"
                  value={values.email}
                  onChange={handleChange}
                  onBlur={handleBlur}
                  required
                  requiredLabel={t("common:required")}
                  error={touched.email ? errors.email : undefined}
                  isolateLtr
                />
                <PasswordField
                  id="login-password"
                  name="password"
                  label={t("auth:password")}
                  value={values.password}
                  onChange={(next) => {
                    void setFieldValue("password", next, true);
                    void setFieldTouched("password", true, false);
                  }}
                  required
                  requiredLabel={t("common:required")}
                  error={touched.password ? errors.password : undefined}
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
                <Button type="submit" block loading={submitting || isSubmitting}>
                  {submitting || isSubmitting ? t("auth:signingIn") : t("auth:signIn")}
                </Button>
              </div>
            </Form>
          )}
        </Formik>
        </SecurePasswordGate>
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
              error={otpError ?? undefined}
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
                setOtpError(null);
                setFormError(null);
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
