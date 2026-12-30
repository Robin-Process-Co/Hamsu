import type { GetStaticProps } from "next";
import { useRouter } from "next/router";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import { LegalText } from "@/components/legal/LegalText";
import { LEGAL_DOCUMENTS } from "@/lib/legal/documents";

/** Closed (404) until the owner's approved text is entered in `lib/legal/documents.ts`. */
export default function TermsPage() {
  const { locale } = useRouter();
  const document = LEGAL_DOCUMENTS.terms;
  return document ? <LegalText kind="terms" document={document} locale={locale === "en" ? "en" : "fa"} /> : null;
}

export const getStaticProps: GetStaticProps = async ({ locale }) =>
  LEGAL_DOCUMENTS.terms ? { props: await serverSideTranslations(locale ?? "fa", ["common"]) } : { notFound: true };
