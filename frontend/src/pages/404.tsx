import Link from "next/link";
import type { GetStaticProps } from "next";
import { useTranslation } from "next-i18next/pages";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import { AuthLayout } from "@/components/auth/AuthLayout";
import buttonStyles from "@/components/ui/Button.module.css";

/** Any address without a page, in the language of that address. */
export default function NotFoundPage() {
  const { t } = useTranslation("common");
  return (
    <AuthLayout title={t("common:notFoundTitle")} subtitle={t("common:notFoundBody")}>
      <Link href="/" className={`${buttonStyles.button} ${buttonStyles.primary} ${buttonStyles.block}`}>
        {t("common:backHome")}
      </Link>
    </AuthLayout>
  );
}

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: await serverSideTranslations(locale ?? "fa", ["common", "auth"]),
});
