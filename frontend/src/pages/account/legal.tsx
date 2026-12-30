import Head from "next/head";
import type { GetStaticProps } from "next";
import { useTranslation } from "next-i18next/pages";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import { LegalAcceptance } from "@/components/account/LegalAcceptance";
import styles from "@/components/account/account.module.css";
import { AuthenticatedAppShell } from "@/components/shell/AuthenticatedAppShell";
import { useUiLocale } from "@/lib/i18n/useUiLocale";

export default function AccountLegalPage() {
  const { t } = useTranslation(["account", "common"]);
  const locale = useUiLocale();
  return (
    <>
      <Head>
        <title>{`${t("account:legal.title")} · ${t("common:appName")}`}</title>
      </Head>
      <AuthenticatedAppShell title={t("account:legal.title")}>
        <main className={styles.page}>
          {/* The acceptance records the language that was read, so another language starts over. */}
          <LegalAcceptance key={locale} locale={locale} />
        </main>
      </AuthenticatedAppShell>
    </>
  );
}

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: await serverSideTranslations(locale ?? "fa", ["common", "dashboard", "account", "navigation"]),
});
