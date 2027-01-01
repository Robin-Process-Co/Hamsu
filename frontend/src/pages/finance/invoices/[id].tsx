import { InvoiceDetail } from "@/components/finance/Invoices";
import { MarketPage } from "@/components/market/MarketPage";
import { invoiceIdProps } from "@/lib/market/pageProps";

export default function InvoicePage({ invoiceId }: { invoiceId: string }) {
  return (
    <MarketPage titleKey="finance.invoice">
      <InvoiceDetail key={invoiceId} invoiceId={invoiceId} />
    </MarketPage>
  );
}

export const getServerSideProps = invoiceIdProps;
