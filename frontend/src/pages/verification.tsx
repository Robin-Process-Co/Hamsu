import Head from "next/head";
import type { GetStaticProps } from "next";
import { useTranslation } from "next-i18next/pages";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import { AuthenticatedAppShell } from "@/components/shell/AuthenticatedAppShell";
import { VerificationJourney } from "@/components/verification/VerificationJourney";

/**
 * Post-registration verification (RA1–RA3, RA9, §11). Direct destination and the target of
 * the dashboard's primary action. The client never approves a step or decides eligibility;
 * participation stays blocked (D-138 inactive).
 */
export default function VerificationPage() {
  const { t } = useTranslation(["verification", "common"]);
  return (
    <>
      <Head>
        <title>{`${t("verification:title")} · ${t("common:appName")}`}</title>
      </Head>
      <AuthenticatedAppShell title={t("verification:title")}>
        <main>
          <VerificationJourney />
        </main>
      </AuthenticatedAppShell>
    </>
  );
}

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: {
    ...(await serverSideTranslations(locale ?? "fa", ["common", "dashboard", "navigation", "verification"])),
  },
});
