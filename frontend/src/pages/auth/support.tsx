import Link from "next/link";
import type { GetStaticProps } from "next";
import { useTranslation } from "next-i18next/pages";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { Alert } from "@/components/ui/Alert";

/**
 * Support entry for recovery paths that cannot complete automatically (§6.5 / §7.1 / §7.3).
 * Ticket alone does not authorize deactivation or email replace.
 */
export default function AuthSupportPage() {
  const { t } = useTranslation(["auth", "common"]);
  return (
    <AuthLayout
      title={t("auth:supportTitle")}
      subtitle={t("auth:supportSubtitle")}
      footer={<Link href="/auth/login">{t("auth:goLogin")}</Link>}
    >
      <Alert tone="info" title={t("auth:supportNoticeTitle")}>
        {t("auth:supportNoticeBody")}
      </Alert>
    </AuthLayout>
  );
}

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: {
    ...(await serverSideTranslations(locale ?? "fa", ["common", "auth"])),
  },
});
