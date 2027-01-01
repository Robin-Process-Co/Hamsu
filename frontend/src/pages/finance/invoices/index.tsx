import { InvoiceList } from "@/components/finance/Invoices";
import { MarketPage } from "@/components/market/MarketPage";
import { marketCommandStaticProps } from "@/lib/market/pageProps";

/** M07: the payer's fee invoices. Only in the preview build until the services open these reads. */
export default function InvoicesPage() {
  return (
    <MarketPage titleKey="finance.title">
      <InvoiceList />
    </MarketPage>
  );
}

export const getStaticProps = marketCommandStaticProps;
