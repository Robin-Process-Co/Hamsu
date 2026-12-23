import { MarketPage } from "@/components/market/MarketPage";
import { OpportunityForm } from "@/components/market/OpportunityForm";
import { marketStaticProps } from "@/lib/market/pageProps";

export default function NewOpportunityPage() {
  return (
    <MarketPage titleKey="form.newTitle">
      <OpportunityForm draft={null} />
    </MarketPage>
  );
}

export const getStaticProps = marketStaticProps;
