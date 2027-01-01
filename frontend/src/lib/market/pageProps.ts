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

/** Pages addressed by one id, given to the page under `name`. The id is only checked for shape here; the API authorizes. */
const idProps = (name: string): GetServerSideProps => async ({ locale, params }) => {
  const id = typeof params?.id === "string" ? params.id : "";
  if (!UUID_RE.test(id)) return { notFound: true };
  return { props: { [name]: id.toLowerCase(), ...(await serverSideTranslations(locale ?? "fa", NAMESPACES)) } };
};

/** Market pages addressed by opportunity id. */
export const marketIdProps = idProps("opportunityId");

/** One invoice of the payer: 404 in an ordinary build, as the invoice list is. */
export const invoiceIdProps: GetServerSideProps = async (context) =>
  MARKET_COMMANDS_ENABLED ? idProps("invoiceId")(context) : { notFound: true };

/** The competition workspace: 404 while the marketplace is read-only. */
export const marketCommandIdProps: GetServerSideProps = async (context) =>
  MARKET_COMMANDS_ENABLED ? marketIdProps(context) : { notFound: true };
