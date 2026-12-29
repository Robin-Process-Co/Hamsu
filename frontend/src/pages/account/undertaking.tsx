import Head from "next/head";
import type { GetStaticProps } from "next";
import { useTranslation } from "next-i18next/pages";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import { Undertaking } from "@/components/account/Undertaking";
import styles from "@/components/account/account.module.css";
import { AuthenticatedAppShell } from "@/components/shell/AuthenticatedAppShell";
import { useUiLocale } from "@/lib/i18n/useUiLocale";

/** The standing platform-fee undertaking of the signed-in party (D-198, D-282). */
export default function UndertakingPage() {
  const { t } = useTranslation(["account", "common"]);
  const locale = useUiLocale();
  return (
    <>
      <Head>
        <title>{`${t("account:undertaking.title")} · ${t("common:appName")}`}</title>
      </Head>
      <AuthenticatedAppShell title={t("account:undertaking.title")}>
        <main className={styles.page}>
          {/* The acceptance records the language that was read, so another language starts over. */}
          <Undertaking key={locale} locale={locale} />
        </main>
      </AuthenticatedAppShell>
    </>
  );
}

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: {
    ...(await serverSideTranslations(locale ?? "fa", ["common", "dashboard", "account", "navigation", "verification"])),
  },
});
