import Link from "next/link";
import type { GetStaticProps } from "next";
import { useTranslation } from "next-i18next/pages";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { LoginForm } from "@/components/auth/LoginForm";

export default function LoginPage() {
  const { t } = useTranslation(["auth", "common"]);

  return (
    <AuthLayout
      allowLogoIntro
      title={t("auth:loginTitle")}
      subtitle={t("auth:loginSubtitle")}
      footer={
        <>
          <span>
            {t("auth:noAccount")}{" "}
            <Link href="/auth/register">{t("auth:goRegister")}</Link>
          </span>
        </>
      }
    >
      <LoginForm />
    </AuthLayout>
  );
}

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: {
    ...(await serverSideTranslations(locale ?? "fa", ["common", "auth"])),
  },
});
