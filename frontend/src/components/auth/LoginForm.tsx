import Link from "next/link";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next/pages";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";

const ERRORS: Record<string, string> = {
  state: "loginStateRejected",
  rejected: "loginRejected",
  unavailable: "loginUnavailable",
};

/**
 * Ordinary sign-in starts the Authorization Code flow.
 * The password is entered on the Keycloak screen, not posted to identity-service.
 */
export function LoginForm() {
  const { t } = useTranslation(["auth", "common"]);
  const router = useRouter();
  const code = typeof router.query.error === "string" ? router.query.error : "";
  const errorKey = ERRORS[code];

  return (
    <div style={{ display: "grid", gap: "1rem" }}>
      {errorKey ? (
        <Alert tone="error" title={t("auth:loginErrorTitle")}>
          {t(`auth:${errorKey}`)}
        </Alert>
      ) : null}
      <Button
        type="button"
        block
        onClick={() => {
          window.location.assign("/api/v1/auth/oidc/start");
        }}
      >
        {t("auth:signIn")}
      </Button>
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
    </div>
  );
}
