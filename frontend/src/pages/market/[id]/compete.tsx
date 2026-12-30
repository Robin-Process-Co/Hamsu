import { CompetitionWorkspace } from "@/components/market/CompetitionWorkspace";
import { MarketPage } from "@/components/market/MarketPage";
import { marketCommandIdProps } from "@/lib/market/pageProps";

export default function CompetitionPage({ opportunityId }: { opportunityId: string }) {
  return (
    <MarketPage titleKey="workspace.title">
      <CompetitionWorkspace key={opportunityId} opportunityId={opportunityId} />
    </MarketPage>
  );
}

export const getServerSideProps = marketCommandIdProps;
