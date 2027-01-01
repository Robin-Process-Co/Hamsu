import Head from "next/head";
import Link from "next/link";
import type { ReactNode } from "react";
import { useTranslation } from "next-i18next/pages";
import { AuthenticatedAppShell } from "@/components/shell/AuthenticatedAppShell";
import { Alert } from "@/components/ui/Alert";
import { MARKET_COMMANDS_ENABLED } from "@/lib/market/flag";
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
          {MARKET_COMMANDS_ENABLED ? <Alert tone="info">{t("market:testEnvironment")}</Alert> : (
            <Alert tone="info" title={t("market:readOnly.title")}>
              {t("market:readOnly.body")}{" "}
              <Link href="/verification">{t("market:readOnly.verification")}</Link>
            </Alert>
          )}
          {children}
        </main>
      </AuthenticatedAppShell>
    </>
  );
}
