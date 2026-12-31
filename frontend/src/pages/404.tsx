import type { GetStaticProps } from "next";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import { NotFoundNotice } from "@/components/shell/NotFoundNotice";

/** Any address without a page, in the language of that address. */
export default function NotFoundPage() {
  return <NotFoundNotice />;
}

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: await serverSideTranslations(locale ?? "fa", ["common", "auth"]),
});
