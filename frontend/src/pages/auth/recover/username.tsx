import Link from "next/link";
import type { GetStaticProps } from "next";
import { FormEvent, useState } from "react";
import { useTranslation } from "next-i18next/pages";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import { AuthLayout } from "@/components/auth/AuthLayout";
import {
  isAuthIntegrationError,
  requestUsernameRecovery,
} from "@/lib/auth/api";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { TextField } from "@/components/ui/TextField";
import { toLatinDigits } from "@/lib/validation/iran";

export default function RecoverUsernamePage() {
  const { t } = useTranslation(["auth", "common"]);
  const [mobile, setMobile] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [outcome, setOutcome] = useState<"smsDeferred" | "support" | "accepted" | null>(
    null,
  );

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setFieldError(null);
    setOutcome(null);
    if (!mobile.trim()) {
      setFieldError(t("auth:fieldRequired"));
      return;
    }
    setSubmitting(true);
    try {
      const result = await requestUsernameRecovery({ verifiedMobile: mobile.trim() });
      if (result.smsDeferred) {
        setOutcome("smsDeferred");
      } else if (result.supportPath) {
        setOutcome("support");
      } else {
        setOutcome("accepted");
      }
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
      {outcome === "smsDeferred" ? (
        <Alert tone="info" title={t("auth:usernameSmsDeferredTitle")}>
          {t("auth:usernameSmsDeferredBody")}
        </Alert>
      ) : null}
      {outcome === "support" ? (
        <Alert tone="warning" title={t("auth:usernameSupportTitle")}>
          <p style={{ margin: 0 }}>{t("auth:usernameSupportBody")}</p>
          <p style={{ marginBlockStart: "0.75rem", marginBlockEnd: 0 }}>
            <Link href="/auth/support">{t("auth:openSupport")}</Link>
          </p>
        </Alert>
      ) : null}
      {outcome === "accepted" ? (
        <Alert tone="info" title={t("auth:recoverUsernameAcceptedTitle")}>
          {t("auth:recoverUsernameAcceptedBody")}
        </Alert>
      ) : null}
      {!outcome ? (
        <form onSubmit={onSubmit} noValidate>
          <div style={{ display: "grid", gap: "1rem" }}>
            <TextField
              id="recover-username-mobile"
              label={t("auth:recoverUsernameMobile")}
              value={mobile}
              onChange={(e) => setMobile(toLatinDigits(e.target.value))}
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
      ) : null}
    </AuthLayout>
  );
}

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: {
    ...(await serverSideTranslations(locale ?? "fa", ["common", "auth"])),
  },
});
