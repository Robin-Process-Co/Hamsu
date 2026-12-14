import type { GetStaticProps } from "next";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import { HomePage } from "@/components/home/HomePage";

/**
 * Public marketing homepage for unauthenticated visitors.
 * Does not redirect to login. Authenticated users may still view `/`
 * and use the header account action when a client session exists.
 */
export default function Home() {
  return <HomePage />;
}

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: {
    ...(await serverSideTranslations(locale ?? "fa", ["common", "home"])),
  },
});
