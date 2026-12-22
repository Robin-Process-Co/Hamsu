import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next/pages";
import { Button } from "@/components/ui/Button";
import { isMarketApiError, marketApi } from "@/lib/market/api";
import type { MyOfferRow, Opportunity, OpportunityState, Page } from "@/lib/market/types";
import { Amount, EmptyBlock, ErrorBlock, Instant, LoadingBlock, ModeBadge, Term } from "./MarketParts";
import { OpportunityCard } from "./MarketplaceList";
import styles from "./market.module.css";

/** Cursor-paged list state shared by the two "my" pages. */
function usePaged<T>(fetchPage: (cursor: string | null) => Promise<Page<T>>, key: string) {
  const router = useRouter();
  const [items, setItems] = useState<T[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = useRef(0);
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;

  const load = useCallback(async (after: string | null) => {
    const id = ++run.current;
    if (after) setLoadingMore(true);
    else setLoading(true);
    try {
      const page = await fetchRef.current(after);
      if (id !== run.current) return;
      setItems((prev) => (after ? [...prev, ...page.items] : page.items));
      setCursor(page.nextCursor);
      setError(null);
    } catch (err) {
      if (id !== run.current) return;
      if (isMarketApiError(err) && err.code === "UNAUTHORIZED") {
        void router.replace("/auth/login?expired=1");
        return;
      }
      setError(err);
    } finally {
      if (id === run.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [router]);

  useEffect(() => {
    void load(null);
  }, [load, key]);

  return { items, cursor, loading, loadingMore, error, load };
}

const OPPORTUNITY_STATES: OpportunityState[] = [
  "Draft", "Pending approval", "Published", "Active", "Ended", "Allocating", "Closed, allocated", "Closed, no winner", "Cancelled",
];

/** M03 My Opportunities: everything the organizer created, in every state. */
export function MyOpportunities() {
  const { t } = useTranslation("market");
  const [state, setState] = useState("");
  const list = usePaged<Opportunity>((cursor) => marketApi.listMyOpportunities({ state, cursor, limit: 12 }), state);
  return (
    <div className={styles.stack}>
      <div className={styles.toolbar}>
        <label className={styles.control}>
          <span>{t("market:filters.state")}</span>
          <select value={state} onChange={(event) => setState(event.target.value)}>
            <option value="">{t("market:filters.all")}</option>
            {OPPORTUNITY_STATES.map((s) => <option key={s} value={s}>{t(`market:state.${s}`)}</option>)}
          </select>
        </label>
        <Link className={styles.linkButton} href="/opportunities/new">{t("market:actions.newOpportunity")}</Link>
      </div>
      {list.loading ? <LoadingBlock label={t("market:loading")} /> : null}
      {!list.loading && list.error ? <ErrorBlock error={list.error} onRetry={() => void list.load(null)} /> : null}
      {!list.loading && !list.error && list.items.length === 0 ? (
        <EmptyBlock
          title={t(state ? "market:myOpportunities.noMatchTitle" : "market:myOpportunities.emptyTitle")}
          body={state ? undefined : t("market:myOpportunities.emptyBody")}
        />
      ) : null}
      {!list.loading && !list.error && list.items.length > 0 ? (
        <>
          <div className={styles.grid}>
            {list.items.map((item) => <OpportunityCard key={item.opportunityId} item={item} href={`/opportunities/${item.opportunityId}`} />)}
          </div>
          {list.cursor ? (
            <div className={styles.center}>
              <Button variant="secondary" loading={list.loadingMore} onClick={() => void list.load(list.cursor)}>{t("market:actions.loadMore")}</Button>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

const OFFER_TONE: Record<MyOfferRow["status"], string> = { active: "success", withdrawn: "neutral", invalidated: "error" };

/** M04 My Offers: the participant's own offers, their rank and any allocation outcome. */
export function MyOffers() {
  const { t } = useTranslation("market");
  const [status, setStatus] = useState("");
  const list = usePaged<MyOfferRow>((cursor) => marketApi.listMyOffers({ status, cursor, limit: 12 }), status);
  return (
    <div className={styles.stack}>
      <div className={styles.toolbar}>
        <label className={styles.control}>
          <span>{t("market:filters.offerStatus")}</span>
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">{t("market:filters.all")}</option>
            {(["active", "withdrawn", "invalidated"] as const).map((s) => <option key={s} value={s}>{t(`market:offerStatus.${s}`)}</option>)}
          </select>
        </label>
      </div>
      {list.loading ? <LoadingBlock label={t("market:loading")} /> : null}
      {!list.loading && list.error ? <ErrorBlock error={list.error} onRetry={() => void list.load(null)} /> : null}
      {!list.loading && !list.error && list.items.length === 0 ? (
        <EmptyBlock
          title={t(status ? "market:myOffers.noMatchTitle" : "market:myOffers.emptyTitle")}
          body={status ? undefined : t("market:myOffers.emptyBody")}
          action={status ? undefined : <Link className={styles.linkButtonSecondary} href="/market">{t("market:nav.marketplace")}</Link>}
        />
      ) : null}
      {!list.loading && !list.error && list.items.length > 0 ? (
        <>
          <div className={styles.grid}>
            {list.items.map((row) => (
              <article key={row.offerId} className={styles.card}>
                <header className={styles.cardHeader}>
                  <h3 className={styles.cardTitle}>
                    <Link href={`/market/${row.opportunityId}/compete`}>{t("market:myOffers.openWorkspace")}</Link>
                  </h3>
                  <div className={styles.badges}>
                    <ModeBadge mode={row.mode} />
                    <span className={`${styles.badge} ${styles[`tone_${OFFER_TONE[row.status]}`]}`}>{t(`market:offerStatus.${row.status}`)}</span>
                    {row.allocation ? (
                      <span className={`${styles.badge} ${styles[`tone_${row.allocation.status === "released" ? "neutral" : row.allocation.status === "finalized" ? "success" : "warning"}`]}`}>
                        {t(`market:allocationStatus.${row.allocation.status}`)}
                      </span>
                    ) : null}
                  </div>
                </header>
                <dl className={styles.terms}>
                  <Term label={t("market:fields.unitPrice")}><Amount value={row.unitPrice} unit={row.transactionCurrency} /></Term>
                  <Term label={t("market:fields.quantity")}><Amount value={row.quantity} /></Term>
                  <Term label={t("market:fields.rank")}>{row.rank ? <Amount value={String(row.rank)} /> : "—"}</Term>
                  <Term label={t("market:fields.endTime")}><Instant iso={row.endTime} /></Term>
                  {row.allocation ? (
                    <Term label={t("market:fields.allocatedQuantity")}><Amount value={row.allocation.quantity} /></Term>
                  ) : null}
                  {row.allocation?.status === "provisional" && row.allocation.reservationExpiresAt ? (
                    <Term label={t("market:fields.responseDeadline")}><Instant iso={row.allocation.reservationExpiresAt} /></Term>
                  ) : null}
                </dl>
              </article>
            ))}
          </div>
          {list.cursor ? (
            <div className={styles.center}>
              <Button variant="secondary" loading={list.loadingMore} onClick={() => void list.load(list.cursor)}>{t("market:actions.loadMore")}</Button>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
