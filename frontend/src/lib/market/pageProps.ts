import type { GetServerSideProps, GetStaticProps } from "next";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";
import { MARKET_COMMANDS_ENABLED } from "./flag";

const NAMESPACES = ["common", "auth", "dashboard", "navigation", "market"];

/** Static market pages that only read. */
export const marketStaticProps: GetStaticProps = async ({ locale }) => ({
  props: { ...(await serverSideTranslations(locale ?? "fa", NAMESPACES)) },
});

/** Static market pages made for a command: 404 while the marketplace is read-only. */
export const marketCommandStaticProps: GetStaticProps = async (context) =>
  MARKET_COMMANDS_ENABLED ? marketStaticProps(context) : { notFound: true };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Market pages addressed by opportunity id. The id is only checked for shape here; the API authorizes. */
export const marketIdProps: GetServerSideProps = async ({ locale, params }) => {
  const id = typeof params?.id === "string" ? params.id : "";
  if (!UUID_RE.test(id)) return { notFound: true };
  return { props: { opportunityId: id.toLowerCase(), ...(await serverSideTranslations(locale ?? "fa", NAMESPACES)) } };
};

/** The competition workspace: 404 while the marketplace is read-only. */
export const marketCommandIdProps: GetServerSideProps = async (context) =>
  MARKET_COMMANDS_ENABLED ? marketIdProps(context) : { notFound: true };
