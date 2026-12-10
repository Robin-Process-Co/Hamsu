import Link from "next/link";
import type { GetStaticProps } from "next";
import { FormEvent, useState } from "react";
import { useTranslation } from "next-i18next";
import { serverSideTranslations } from "next-i18next/serverSideTranslations";
import { AuthLayout } from "@/components/auth/AuthLayout";
import {
  isAuthIntegrationError,
  requestUsernameRecovery,
} from "@/lib/auth/api";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { TextField } from "@/components/ui/TextField";

export default function RecoverUsernamePage() {
  const { t } = useTranslation(["auth", "common"]);
  const [mobile, setMobile] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setFieldError(null);
    if (!mobile.trim()) {
      setFieldError(t("auth:fieldRequired"));
      return;
    }
    setSubmitting(true);
    try {
      await requestUsernameRecovery({ verifiedMobile: mobile.trim() });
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
      title={t("auth:recoverUsernameTitle")}
      subtitle={t("auth:recoverUsernameSubtitle")}
      footer={<Link href="/auth/login">{t("auth:goLogin")}</Link>}
    >
      {error ? (
        <Alert tone="error" title={t("common:integrationGapTitle")}>
          {error}
        </Alert>
      ) : null}
      <form onSubmit={onSubmit} noValidate>
        <div style={{ display: "grid", gap: "1rem" }}>
          <TextField
            id="recover-username-mobile"
            label={t("auth:recoverUsernameMobile")}
            value={mobile}
            onChange={(e) => setMobile(e.target.value)}
            required
            requiredLabel={t("common:required")}
            error={fieldError ?? undefined}
            isolateLtr
            inputMode="tel"
            autoComplete="tel"
          />
          <Button type="submit" block loading={submitting}>
            {t("auth:recoverUsernameSubmit")}
          </Button>
        </div>
      </form>
    </AuthLayout>
  );
}

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: {
    ...(await serverSideTranslations(locale ?? "fa", ["common", "auth"])),
  },
});
