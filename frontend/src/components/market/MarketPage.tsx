import Head from "next/head";
import type { ReactNode } from "react";
import { useTranslation } from "next-i18next/pages";
import { AuthenticatedAppShell } from "@/components/shell/AuthenticatedAppShell";
import { MarketNotice } from "./MarketNotice";
import styles from "./market.module.css";

/** Shared frame for the marketplace pages inside the application shell, whose navigation carries M02–M04. */
export function MarketPage({ titleKey, children }: { titleKey: string; children: ReactNode }) {
  const { t } = useTranslation(["market", "common"]);
  const title = t(`market:${titleKey}`);
  return (
    <>
      <Head>
        <title>{`${title} · ${t("common:appName")}`}</title>
      </Head>
      <AuthenticatedAppShell title={title}>
        <main className={styles.page}>
          <MarketNotice />
          {children}
        </main>
      </AuthenticatedAppShell>
    </>
  );
}
