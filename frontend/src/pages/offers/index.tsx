import { MarketPage } from "@/components/market/MarketPage";
import { MyOffers } from "@/components/market/MyLists";
import { marketStaticProps } from "@/lib/market/pageProps";

/** M04 My Offers. Read-only (Decision D-195). */
export default function MyOffersPage() {
  return (
    <MarketPage titleKey="myOffers.title">
      <MyOffers />
    </MarketPage>
  );
}

export const getStaticProps = marketStaticProps;
