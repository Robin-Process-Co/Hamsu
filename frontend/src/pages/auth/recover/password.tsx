import Link from "next/link";
import type { GetStaticProps } from "next";
import { FormEvent, useState } from "react";
import { useTranslation } from "next-i18next/pages";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { isAuthIntegrationError, requestPasswordReset } from "@/lib/auth/api";
import { Alert } from "@/components/ui/Alert";
import fieldStyles from "@/components/ui/Field.module.css";
import { Button } from "@/components/ui/Button";
import { TextField } from "@/components/ui/TextField";

export default function RecoverPasswordPage() {
  const { t } = useTranslation(["auth", "common"]);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setFieldError(null);
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setFieldError(t("auth:emailInvalid"));
      return;
    }
    setSubmitting(true);
    try {
      await requestPasswordReset({ email: email.trim() });
      setSubmitted(true);
    } catch (err) {
      if (isAuthIntegrationError(err)) {
        setError(t("common:serviceUnavailable"));
      } else {
        setError(t("common:serviceUnavailable"));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title={t("auth:recoverPasswordTitle")}
      subtitle={t("auth:recoverPasswordSubtitle")}
      footer={<Link href="/auth/login">{t("auth:goLogin")}</Link>}
    >
      {error ? (
        <Alert tone="error" title={t("common:integrationGapTitle")}>
          {error}
        </Alert>
      ) : null}
      {submitted ? (
        <Alert tone="info" title={t("auth:recoverPasswordAcceptedTitle")}>
          {t("auth:recoverPasswordAcceptedBody")}
        </Alert>
      ) : (
        <form onSubmit={onSubmit} noValidate>
          <div className={fieldStyles.stack}>
            <TextField
              id="recover-password-email"
              label={t("auth:email")}
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              requiredLabel={t("common:required")}
              error={fieldError ?? undefined}
              isolateLtr
            />
            <Button type="submit" block loading={submitting}>
              {t("auth:recoverPasswordSubmit")}
            </Button>
          </div>
        </form>
      )}
    </AuthLayout>
  );
}

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: {
    ...(await serverSideTranslations(locale ?? "fa", ["common", "auth"])),
  },
});
