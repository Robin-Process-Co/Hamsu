import Link from "next/link";
import type { GetStaticProps } from "next";
import { FormEvent, useLayoutEffect, useState } from "react";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next/pages";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { completePasswordReset, isAuthIntegrationError } from "@/lib/auth/api";
import { passwordSchema } from "@/lib/validation/authSchemas";
import { browserIsSecurePasswordContext, SecurePasswordGate } from "@/components/auth/SecurePasswordGate";
import { Alert } from "@/components/ui/Alert";
import fieldStyles from "@/components/ui/Field.module.css";
import { Button } from "@/components/ui/Button";
import { PasswordField } from "@/components/ui/PasswordField";

/**
 * Reads the single-use reset token from the URL fragment first.
 * A fragment is not sent to the edge or to Next.js. A legacy query token is
 * accepted once, then moved into the fragment so later requests omit it.
 */
function readResetToken(): string {
  if (typeof window === "undefined") return "";
  const hash = window.location.hash.replace(/^#/, "");
  const fromHash = new URLSearchParams(hash).get("token")?.trim() ?? "";
  if (fromHash) return fromHash;
  return new URLSearchParams(window.location.search).get("token")?.trim() ?? "";
}

function relocateLegacyQueryToken(token: string) {
  if (!window.location.search.includes("token=")) return;
  window.history.replaceState(null, "", `${window.location.pathname}#token=${encodeURIComponent(token)}`);
}

function clearResetTokenFromAddressBar() {
  window.history.replaceState(null, "", window.location.pathname);
}

/**
 * §7.2 password-reset completion. The token stays in the browser and is posted
 * only to the recovery API. Success does not establish a session.
 * Translations are loaded with getStaticProps so the production standalone
 * image can render this page without next-i18next.config.js at request time.
 */
export default function RecoverPasswordCompletePage() {
  const { t } = useTranslation(["auth", "common"]);
  const router = useRouter();
  const [token, setToken] = useState("");
  const [ready, setReady] = useState(false);
  const [linkRejected, setLinkRejected] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useLayoutEffect(() => {
    const apply = () => {
      const value = readResetToken();
      if (value) relocateLegacyQueryToken(value);
      setToken(value);
      setLinkRejected(!value);
      setReady(true);
    };
    apply();
    window.addEventListener("hashchange", apply);
    router.events.on("hashChangeComplete", apply);
    return () => {
      window.removeEventListener("hashchange", apply);
      router.events.off("hashChangeComplete", apply);
    };
  }, [router.events]);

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
      next.password = t(`auth:${parsed.error.issues[0]?.message ?? "passwordInvalid"}`);
    }
    if (password !== confirmPassword) {
      next.confirmPassword = t("auth:passwordMismatch");
    }
    if (!token) {
      setLinkRejected(true);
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
      setToken("");
      clearResetTokenFromAddressBar();
    } catch (err) {
      if (isAuthIntegrationError(err) && err.code === "VALIDATION") {
        if (/complexity/i.test(err.message)) {
          setFieldErrors({ password: t("auth:passwordInvalid") });
        } else {
          setLinkRejected(true);
          setToken("");
          clearResetTokenFromAddressBar();
        }
      } else {
        setError(t("common:serviceUnavailable"));
      }
    } finally {
      setSubmitting(false);
    }
  }

  const showForm = ready && !linkRejected && !done && Boolean(token);

  return (
    <AuthLayout
      title={t("auth:resetCompleteTitle")}
      subtitle={showForm ? t("auth:resetCompleteSubtitle") : undefined}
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
      ) : null}
      {ready && linkRejected ? (
        <div className={fieldStyles.stack}>
          <Alert tone="error">{t("auth:resetLinkInvalid")}</Alert>
          <Button type="button" block onClick={() => void router.push("/auth/recover/password")}>
            {t("auth:resetRequestAgain")}
          </Button>
        </div>
      ) : null}
      {showForm ? (
        <SecurePasswordGate
          insecure={
            <Alert tone="info" title={t("auth:secureChannelRequiredTitle")}>
              {t("auth:secureChannelRequiredBody")}
            </Alert>
          }
        >
          <form onSubmit={onSubmit} noValidate>
            <div className={fieldStyles.stack}>
              <PasswordField
                id="reset-password"
                label={t("auth:newPassword")}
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
      ) : null}
    </AuthLayout>
  );
}

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: {
    ...(await serverSideTranslations(locale ?? "fa", ["common", "auth"])),
  },
});
