import { MarketPage } from "@/components/market/MarketPage";
import { MyOpportunities } from "@/components/market/MyLists";
import { marketStaticProps } from "@/lib/market/pageProps";

/** M03 My Opportunities. Read-only (Decision D-195). */
export default function MyOpportunitiesPage() {
  return (
    <MarketPage titleKey="myOpportunities.title">
      <MyOpportunities />
    </MarketPage>
  );
}

export const getStaticProps = marketStaticProps;
