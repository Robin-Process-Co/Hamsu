import Link from "next/link";
import type { GetStaticProps } from "next";
import { useTranslation } from "next-i18next/pages";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { RegisterWizard } from "@/components/auth/RegisterWizard";

export default function RegisterPage() {
  const { t } = useTranslation(["auth", "common"]);

  return (
    <AuthLayout
      allowLogoIntro
      title={t("auth:registerTitle")}
      subtitle={t("auth:registerSubtitle")}
      footer={
        <span>
          {t("auth:hasAccount")}{" "}
          <Link href="/auth/login">{t("auth:goLogin")}</Link>
        </span>
      }
    >
      <RegisterWizard />
    </AuthLayout>
  );
}

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: {
    ...(await serverSideTranslations(locale ?? "fa", ["common", "auth"])),
  },
});
