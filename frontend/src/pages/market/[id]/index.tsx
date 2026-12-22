import { MarketPage } from "@/components/market/MarketPage";
import { OpportunityDetail } from "@/components/market/OpportunityDetail";
import { marketIdProps } from "@/lib/market/pageProps";

export default function OpportunityPage({ opportunityId }: { opportunityId: string }) {
  return (
    <MarketPage titleKey="detail.title">
      <OpportunityDetail opportunityId={opportunityId} manage={false} />
    </MarketPage>
  );
}

export const getServerSideProps = marketIdProps;
