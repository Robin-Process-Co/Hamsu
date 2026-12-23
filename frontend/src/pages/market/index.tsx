import { MarketPage } from "@/components/market/MarketPage";
import { MarketplaceList } from "@/components/market/MarketplaceList";
import { marketStaticProps } from "@/lib/market/pageProps";

/** M02 Marketplace. Deferred destination: built only with the market preview flag. */
export default function MarketplacePage() {
  return (
    <MarketPage titleKey="marketplace.title">
      <MarketplaceList />
    </MarketPage>
  );
}

export const getStaticProps = marketStaticProps;
