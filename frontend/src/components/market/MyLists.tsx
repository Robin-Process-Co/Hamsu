import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next/pages";
import { signInPath } from "@/lib/auth/sessionHold";
import { Button } from "@/components/ui/Button";
import { isMarketApiError, marketApi } from "@/lib/market/api";
import { MARKET_COMMANDS_ENABLED } from "@/lib/market/flag";
import { needsAnswer, OFFER_GROUPS, offerGroup, type OfferGroup } from "@/lib/market/offers";
import type { MyOfferRow, Opportunity, OpportunityState, Page } from "@/lib/market/types";
import { Amount, EmptyBlock, ErrorBlock, Instant, LoadingBlock, ModeBadge, Term, TimeLeft } from "./MarketParts";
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
        void router.replace(signInPath());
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

/** One list filter kept in the address, so a reload or the back button keeps the choice. */
function useQueryChoice(key: string, allowed: readonly string[]): [string, (value: string) => void] {
  const router = useRouter();
  const raw = router.query[key];
  const value = typeof raw === "string" && allowed.includes(raw) ? raw : "";
  const set = (next: string) => {
    const query = { ...router.query };
    if (next) query[key] = next;
    else delete query[key];
    void router.replace({ pathname: router.pathname, query }, undefined, { shallow: true, scroll: false });
  };
  return [value, set];
}

/** M03 My Opportunities: everything the organizer created, in every state. */
export function MyOpportunities() {
  const { t } = useTranslation("market");
  const [state, setState] = useQueryChoice("state", OPPORTUNITY_STATES);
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
        {MARKET_COMMANDS_ENABLED ? <Link className={styles.linkButton} href="/opportunities/new">{t("market:actions.newOpportunity")}</Link> : null}
      </div>
      {list.loading ? <LoadingBlock label={t("market:loading")} /> : null}
      {!list.loading && list.error ? <ErrorBlock error={list.error} onRetry={() => void list.load(null)} /> : null}
      {!list.loading && !list.error && list.items.length === 0 ? (
        <EmptyBlock
          title={t(state ? "market:myOpportunities.noMatchTitle" : "market:myOpportunities.emptyTitle")}
          body={state ? undefined : t(MARKET_COMMANDS_ENABLED ? "market:myOpportunities.emptyBody" : "market:readOnly.opportunitiesEmpty")}
        />
      ) : null}
      {!list.loading && !list.error && list.items.length > 0 ? (
        <>
          <div className={styles.grid}>
            {list.items.map((item) => (
              <OpportunityCard
                key={item.opportunityId}
                item={item}
                manage
                href={MARKET_COMMANDS_ENABLED && item.state === "Draft" && !item.isRemainder ? `/opportunities/${item.opportunityId}?edit=1` : `/opportunities/${item.opportunityId}`}
              />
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

const GROUP_TONE: Record<OfferGroup, string> = {
  reserve: "warning", provisional: "warning", active: "success", pending: "info", confirmed: "success",
  unsuccessful: "neutral", withdrawn: "neutral", invalidated: "error",
};

export function OfferCard({ row, group, now }: { row: MyOfferRow; group: OfferGroup; now: number }) {
  const { t } = useTranslation("market");
  const answer = needsAnswer(row, now);
  // Selected and not confirmed, but no window runs now: the page of the competition says why.
  const closed = !answer && row.allocation?.status === "provisional" && !row.allocation.confirmedAt;
  const target = group === "active" ? "my-offer" : row.allocation ? "allocation" : "ranking";
  // The competition workspace is closed while the marketplace is read-only; the terms stay readable.
  const href = MARKET_COMMANDS_ENABLED ? `/market/${row.opportunityId}/compete#${target}` : `/market/${row.opportunityId}`;
  const action =
    !MARKET_COMMANDS_ENABLED ? "market:actions.viewTerms"
    : group === "active" ? "market:actions.reviseOrWithdraw"
    : answer ? "market:actions.answerAllocation"
    : "market:actions.viewResult";
  return (
    <article className={styles.card} data-mode={row.mode}>
      <header className={styles.cardHeader}>
        <div className={styles.badges}>
          <ModeBadge mode={row.mode} />
          <span className={`${styles.badge} ${styles[`tone_${GROUP_TONE[group]}`]}`}>{t(`market:offerGroup.${group}.badge`)}</span>
          {group === "unsuccessful" && row.competitionPhase === "cancelled" ? (
            <span className={`${styles.badge} ${styles.tone_error}`}>{t("market:competitionStatus.cancelled")}</span>
          ) : null}
        </div>
        <h3 className={styles.cardTitle}>
          <Link href={href}><bdi>{row.title || t("market:untitled")}</bdi></Link>
        </h3>
      </header>
      <dl className={styles.figures}>
        <div>
          <dt>{t("market:offer.myPrice")}</dt>
          <dd><Amount value={row.unitPrice} unit={row.priceUnit ?? row.transactionCurrency} /></dd>
        </div>
        <div>
          <dt>{t(row.allocation && group !== "unsuccessful" ? "market:fields.allocatedQuantity" : "market:fields.quantity")}</dt>
          <dd><Amount value={row.allocation && group !== "unsuccessful" ? row.allocation.quantity : row.quantity} unit={row.quantityUnit} /></dd>
        </div>
      </dl>
      <dl className={styles.terms}>
        {group === "active" && row.rank ? <Term label={t("market:fields.rank")}><Amount value={String(row.rank)} /></Term> : null}
        {group === "active" || group === "pending" ? <Term label={t("market:fields.endTime")}><Instant iso={row.endTime} /></Term> : null}
        {group === "active" && row.withdrawalDeadline ? (
          <Term label={t("market:fields.withdrawalDeadline")}><Instant iso={row.withdrawalDeadline} /></Term>
        ) : null}
        {row.allocation?.status === "provisional" && row.allocation.reservationExpiresAt ? (
          <Term label={t("market:fields.confirmDeadline")}>
            <Instant iso={row.allocation.reservationExpiresAt} />
          </Term>
        ) : null}
      </dl>
      <div className={styles.schedule}>
        {group === "active" ? <TimeLeft targetIso={row.endTime} label={t("market:timeLeft.toEnd")} /> : null}
        {/* Answering is closed while the marketplace is read-only; the deadline itself stays listed above. */}
        {MARKET_COMMANDS_ENABLED && row.allocation?.status === "provisional" ? (
          <TimeLeft
            targetIso={row.allocation.reservationExpiresAt}
            label={t("market:timeLeft.toConfirm")}
          />
        ) : null}
        {/* These two notes invite an action that is closed while the marketplace is read-only. */}
        {MARKET_COMMANDS_ENABLED || !(answer || group === "active") ? (
          <span>{t(answer ? "market:offerGroup.answerNote" : closed ? `market:offerGroup.${row.allocation?.reservationExpiresAt ? "lateNote" : "heldNote"}` : `market:offerGroup.${group}.note`)}</span>
        ) : null}
      </div>
      <Link className={styles.cardAction} href={href} aria-hidden="true" tabIndex={-1}>{t(action)}</Link>
    </article>
  );
}

/**
 * M04 My Offers: the participant's own offers grouped by where they stand, with what needs
 * an answer first. Each card names the opportunity and the next permitted step.
 */
export function MyOffers() {
  const { t } = useTranslation("market");
  const [status, setStatus] = useQueryChoice("status", ["active", "withdrawn", "invalidated"]);
  const list = usePaged<MyOfferRow>((cursor) => marketApi.listMyOffers({ status, cursor, limit: 24 }), status);
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => setNow(Date.now()), [list.items]);

  const groups = new Map<OfferGroup, MyOfferRow[]>();
  if (now !== null) {
    for (const row of list.items) {
      const group = offerGroup(row, now);
      groups.set(group, [...(groups.get(group) ?? []), row]);
    }
  }
  const present = OFFER_GROUPS.filter((group) => groups.has(group));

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
        {present.length > 1 ? (
          <nav className={styles.jumpNav} aria-label={t("market:myOffers.groups")}>
            {present.map((group) => (
              <a key={group} href={`#group-${group}`}>
                {t(`market:offerGroup.${group}.title`)} <span className={styles.count}><Amount value={String(groups.get(group)!.length)} /></span>
              </a>
            ))}
          </nav>
        ) : null}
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
          {present.map((group) => (
            <section key={group} id={`group-${group}`} className={styles.group} aria-labelledby={`group-${group}-title`}>
              <h2 id={`group-${group}-title`} className={styles.groupTitle}>
                {t(`market:offerGroup.${group}.title`)} <span className={styles.count}><Amount value={String(groups.get(group)!.length)} /></span>
              </h2>
              <div className={styles.grid}>
                {groups.get(group)!.map((row) => <OfferCard key={row.offerId} row={row} group={group} now={now!} />)}
              </div>
            </section>
          ))}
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
