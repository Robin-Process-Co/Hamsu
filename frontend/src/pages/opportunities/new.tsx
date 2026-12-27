import { MarketPage } from "@/components/market/MarketPage";
import { OpportunityForm } from "@/components/market/OpportunityForm";
import { marketCommandStaticProps } from "@/lib/market/pageProps";

export default function NewOpportunityPage() {
  return (
    <MarketPage titleKey="form.newTitle">
      <OpportunityForm draft={null} />
    </MarketPage>
  );
}

export const getStaticProps = marketCommandStaticProps;
