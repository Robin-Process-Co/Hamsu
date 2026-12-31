import Head from "next/head";
import type { GetStaticProps } from "next";
import { useTranslation } from "next-i18next/pages";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import { LegalAcceptance } from "@/components/account/LegalAcceptance";
import { PrivacyRequests } from "@/components/account/PrivacyRequests";
import styles from "@/components/account/account.module.css";
import { AuthenticatedAppShell } from "@/components/shell/AuthenticatedAppShell";
import { TabPanel, Tabs } from "@/components/ui/Tabs";
import { usePageTab } from "@/lib/ui/usePageTab";
import { useUiLocale } from "@/lib/i18n/useUiLocale";

const TABS = ["texts", "requests"] as const;
const TAB_BASE = "legal";

/** The texts of the platform and the requests about one's own data (OD-124, OD-126, OD-127). */
export default function AccountLegalPage() {
  const { t } = useTranslation(["account", "common"]);
  const locale = useUiLocale();
  const [tab, setTab] = usePageTab(TABS, "texts", TAB_BASE);
  return (
    <>
      <Head>
        <title>{`${t("account:legal.title")} · ${t("common:appName")}`}</title>
      </Head>
      <AuthenticatedAppShell title={t("account:legal.title")}>
        <main className={styles.page}>
          <Tabs items={TABS.map((id) => ({ id, label: t(`account:requests.tabs.${id}`) }))} value={tab} onChange={setTab} label={t("account:requests.tabs.label")} idBase={TAB_BASE} />
          <TabPanel idBase={TAB_BASE} id="texts" active={tab === "texts"}>
            <div className={styles.stack}>
              {/* The acceptance records the language that was read, so another language starts over. */}
              <LegalAcceptance key={locale} locale={locale} />
            </div>
          </TabPanel>
          <TabPanel idBase={TAB_BASE} id="requests" active={tab === "requests"} lazy>
            <PrivacyRequests locale={locale} />
          </TabPanel>
        </main>
      </AuthenticatedAppShell>
    </>
  );
}

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: await serverSideTranslations(locale ?? "fa", ["common", "dashboard", "account", "navigation"]),
});
