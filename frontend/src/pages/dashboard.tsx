import Head from "next/head";
import type { GetStaticProps } from "next";
import { useTranslation } from "next-i18next/pages";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import { AuthenticatedAppShell } from "@/components/shell/AuthenticatedAppShell";
import { DashboardHome } from "@/components/dashboard/DashboardHome";

/**
 * Limited dashboard after registration or sign-in.
 * Commercial participation stays blocked until verification rules say otherwise.
 */
export default function DashboardPage() {
  const { t } = useTranslation(["dashboard", "common"]);
  return (
    <>
      <Head>
        <title>{t("dashboard:title")} · {t("common:appName")}</title>
      </Head>
      <AuthenticatedAppShell title={t("dashboard:title")}>
        <main>
          <DashboardHome />
        </main>
      </AuthenticatedAppShell>
    </>
  );
}

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: {
    ...(await serverSideTranslations(locale ?? "fa", ["common", "auth", "dashboard", "verification"])),
  },
});
