import { MarketPage } from "@/components/market/MarketPage";
import { MyOffers } from "@/components/market/MyLists";
import { marketStaticProps } from "@/lib/market/pageProps";

/** M04 My Offers. Deferred destination: built only with the market preview flag. */
export default function MyOffersPage() {
  return (
    <MarketPage titleKey="myOffers.title">
      <MyOffers />
    </MarketPage>
  );
}

export const getStaticProps = marketStaticProps;
