import Link from "next/link";
import type { GetServerSideProps } from "next";
import { FormEvent, useMemo, useState } from "react";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next/pages";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { completePasswordReset, isAuthIntegrationError } from "@/lib/auth/api";
import { passwordSchema } from "@/lib/validation/authSchemas";
import { browserIsSecurePasswordContext, SecurePasswordGate } from "@/components/auth/SecurePasswordGate";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { PasswordField } from "@/components/ui/PasswordField";

/**
 * §7.2 password-reset completion. Token is read once from the query string for the form POST;
 * successful reset does not establish a session.
 */
export default function RecoverPasswordCompletePage() {
  const { t } = useTranslation(["auth", "common"]);
  const router = useRouter();
  const token = useMemo(() => {
    const value = router.query.token;
    return typeof value === "string" ? value : "";
  }, [router.query.token]);

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!browserIsSecurePasswordContext()) {
      setError(t("auth:secureChannelRequiredBody"));
      return;
    }
    setError(null);
    const next: Record<string, string> = {};
    const parsed = passwordSchema.safeParse(password);
    if (!parsed.success) {
      next.password = t(
        `auth:${parsed.error.issues[0]?.message ?? "passwordInvalid"}`,
      );
    }
    if (password !== confirmPassword) {
      next.confirmPassword = t("auth:passwordMismatch");
    }
    if (!token) {
      setError(t("auth:resetLinkInvalid"));
      return;
    }
    if (Object.keys(next).length) {
      setFieldErrors(next);
      return;
    }
    setFieldErrors({});
    setSubmitting(true);
    try {
      await completePasswordReset({ token, password });
      setDone(true);
      // Drop token from the address bar without logging it.
      void router.replace("/auth/recover/password/complete", undefined, {
        shallow: true,
      });
    } catch (err) {
      if (isAuthIntegrationError(err) && err.code === "VALIDATION") {
        setError(t("auth:resetLinkInvalid"));
      } else {
        setError(t("common:serviceUnavailable"));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title={t("auth:resetCompleteTitle")}
      subtitle={t("auth:resetCompleteSubtitle")}
      footer={<Link href="/auth/login">{t("auth:goLogin")}</Link>}
    >
      {error ? (
        <Alert tone="error" title={t("common:integrationGapTitle")}>
          {error}
        </Alert>
      ) : null}
      {done ? (
        <Alert tone="success" title={t("auth:resetCompleteSuccessTitle")}>
          {t("auth:resetCompleteSuccessBody")}
        </Alert>
      ) : (
        <SecurePasswordGate
          insecure={
            <Alert tone="info" title={t("auth:secureChannelRequiredTitle")}>
              {t("auth:secureChannelRequiredBody")}
            </Alert>
          }
        >
        <form onSubmit={onSubmit} noValidate>
          <div style={{ display: "grid", gap: "1rem" }}>
            <PasswordField
              id="reset-password"
              label={t("auth:password")}
              value={password}
              onChange={setPassword}
              required
              requiredLabel={t("common:required")}
              helpText={t("auth:passwordRules")}
              error={fieldErrors.password}
              autoComplete="new-password"
            />
            <PasswordField
              id="reset-password-confirm"
              label={t("auth:confirmPassword")}
              value={confirmPassword}
              onChange={setConfirmPassword}
              required
              requiredLabel={t("common:required")}
              error={fieldErrors.confirmPassword}
              autoComplete="new-password"
            />
            <Button type="submit" block loading={submitting}>
              {t("auth:resetCompleteSubmit")}
            </Button>
          </div>
        </form>
        </SecurePasswordGate>
      )}
    </AuthLayout>
  );
}

export const getServerSideProps: GetServerSideProps = async ({ locale }) => ({
  props: {
    ...(await serverSideTranslations(locale ?? "fa", ["common", "auth"])),
  },
});
