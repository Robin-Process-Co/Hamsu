import type { GetStaticProps } from "next";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import { LegalPage } from "@/components/legal/LegalPage";

export default function TermsPage() {
  return <LegalPage kind="terms" />;
}

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: await serverSideTranslations(locale ?? "fa", ["common", "auth"]),
});
