import Head from "next/head";
import type { GetStaticProps } from "next";
import { useTranslation } from "next-i18next/pages";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import { CategoryCorrection } from "@/components/account/CategoryCorrection";
import styles from "@/components/account/account.module.css";
import { AuthenticatedAppShell } from "@/components/shell/AuthenticatedAppShell";
import { useUiLocale } from "@/lib/i18n/useUiLocale";

/** Correcting whether the account is Iranian or not (OD-125). It opens from the verification page. */
export default function AccountCategoryPage() {
  const { t } = useTranslation(["account", "common"]);
  const locale = useUiLocale();
  return (
    <>
      <Head>
        <title>{`${t("account:category.title")} · ${t("common:appName")}`}</title>
      </Head>
      <AuthenticatedAppShell title={t("account:category.title")}>
        <main className={styles.page}>
          <CategoryCorrection locale={locale} />
        </main>
      </AuthenticatedAppShell>
    </>
  );
}

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: await serverSideTranslations(locale ?? "fa", ["common", "dashboard", "account", "auth", "verification", "navigation"]),
});
