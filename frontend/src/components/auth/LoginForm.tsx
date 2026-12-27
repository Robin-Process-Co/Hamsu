import Link from "next/link";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next/pages";
import { Alert } from "@/components/ui/Alert";
import fieldStyles from "@/components/ui/Field.module.css";
import { Button } from "@/components/ui/Button";

const ERRORS: Record<string, string> = {
  state: "loginStateRejected",
  rejected: "loginRejected",
  unavailable: "loginUnavailable",
};

/**
 * Shown only after an authentication error, cancellation, expiry, or logout.
 * A direct visit to /auth/login redirects to the Keycloak form before this renders.
 * The password is entered on the Keycloak screen, not posted to identity-service.
 */
export function LoginForm() {
  const { t } = useTranslation(["auth", "common"]);
  const router = useRouter();
  const code = typeof router.query.error === "string" ? router.query.error : "";
  const errorKey = code ? (ERRORS[code] ?? "loginRejected") : "";
  const loggedOut = router.query.logged_out === "1";
  const expired = router.query.expired === "1";
  const required = router.query.expired === "0";
  const cancelled = router.query.cancelled === "1";

  return (
    <div className={fieldStyles.stack}>
      {errorKey ? (
        <Alert tone="error" title={t("auth:loginErrorTitle")}>
          {t(`auth:${errorKey}`)}
        </Alert>
      ) : null}
      {loggedOut ? (
        <Alert tone="info" title={t("auth:loginLoggedOutTitle")}>
          {t("auth:loginLoggedOut")}
        </Alert>
      ) : null}
      {expired ? (
        <Alert tone="info" title={t("auth:loginExpiredTitle")}>
          {t("auth:loginExpired")}
        </Alert>
      ) : null}
      {required ? <Alert tone="info">{t("auth:loginRequired")}</Alert> : null}
      {cancelled ? (
        <Alert tone="info" title={t("auth:loginCancelledTitle")}>
          {t("auth:loginCancelled")}
        </Alert>
      ) : null}
      <Button
        type="button"
        block
        onClick={() => {
          const locale = router.locale === "en" ? "en" : "fa";
          window.location.assign(`/api/v1/auth/oidc/start?ui_locales=${locale}`);
        }}
      >
        {t("auth:signIn")}
      </Button>
      <div className={fieldStyles.links}>
        <Link href="/auth/recover/password">{t("auth:forgotPassword")}</Link>
        <Link href="/auth/recover/username">{t("auth:forgotUsername")}</Link>
      </div>
    </div>
  );
}
