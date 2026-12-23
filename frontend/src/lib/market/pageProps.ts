import type { GetServerSideProps, GetStaticProps } from "next";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import { MARKET_PREVIEW_ENABLED } from "./flag";

const NAMESPACES = ["common", "auth", "dashboard", "navigation", "market"];

/** Static market pages: 404 unless the preview flag was set at build time. */
export const marketStaticProps: GetStaticProps = async ({ locale }) => {
  if (!MARKET_PREVIEW_ENABLED) return { notFound: true };
  return { props: { ...(await serverSideTranslations(locale ?? "fa", NAMESPACES)) } };
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Market pages addressed by opportunity id. The id is only checked for shape here; the API authorizes. */
export const marketIdProps: GetServerSideProps = async ({ locale, params }) => {
  const id = typeof params?.id === "string" ? params.id : "";
  if (!MARKET_PREVIEW_ENABLED || !UUID_RE.test(id)) return { notFound: true };
  return { props: { opportunityId: id.toLowerCase(), ...(await serverSideTranslations(locale ?? "fa", NAMESPACES)) } };
};
