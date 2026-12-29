import Link from "next/link";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next/pages";
import { MarketPage } from "@/components/market/MarketPage";
import { ErrorBlock, LoadingBlock, RejectionNotice } from "@/components/market/MarketParts";
import { OpportunityDetail } from "@/components/market/OpportunityDetail";
import { OpportunityForm } from "@/components/market/OpportunityForm";
import styles from "@/components/market/market.module.css";
import { marketApi } from "@/lib/market/api";
import { MARKET_COMMANDS_ENABLED } from "@/lib/market/flag";
import { marketIdProps } from "@/lib/market/pageProps";
import type { Opportunity } from "@/lib/market/types";
import { isRefusal, useLoad } from "@/lib/market/useLoad";

function EditDraft({ opportunityId }: { opportunityId: string }) {
  const { t } = useTranslation("market");
  const { data, error, loading, reload } = useLoad<Opportunity>(() => marketApi.getOpportunity(opportunityId), [opportunityId]);
  if (loading && !data) return <LoadingBlock label={t("market:loading")} />;
  // A refresh that merely failed keeps the form and what was typed in it; a refusal does not.
  if (!data || isRefusal(error)) return <ErrorBlock error={error} onRetry={() => void reload()} />;
  // Only the organizer's own draft is editable; anything else falls back to the read view.
  if (data.state !== "Draft" || !data.viewerIsOrganizer || !data.rowVersion) {
    return <OpportunityDetail opportunityId={opportunityId} manage />;
  }
  return (
    <div className={styles.stack}>
      <div>
        <Link className={styles.linkButtonSecondary} href={`/opportunities/${opportunityId}`}>{t("market:actions.backToDraft")}</Link>
      </div>
      {/* The list opens a draft here directly, so the reviewer's reason must be on this page too. */}
      <RejectionNotice item={data} />
      <OpportunityForm draft={data} />
    </div>
  );
}

/** M03 detail: manage one of the organizer's own opportunities, or edit its draft. */
export default function ManageOpportunityPage({ opportunityId }: { opportunityId: string }) {
  const router = useRouter();
  const editing = MARKET_COMMANDS_ENABLED && router.query.edit === "1";
  return (
    <MarketPage titleKey={editing ? "form.editTitle" : MARKET_COMMANDS_ENABLED ? "manage.pageTitle" : "detail.title"}>
      {editing ? <EditDraft opportunityId={opportunityId} /> : <OpportunityDetail opportunityId={opportunityId} manage />}
    </MarketPage>
  );
}

export const getServerSideProps = marketIdProps;
