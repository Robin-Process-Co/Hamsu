import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next/pages";
import { Button } from "@/components/ui/Button";
import { isMarketApiError, marketApi, type MarketplaceQuery } from "@/lib/market/api";
import type { Opportunity } from "@/lib/market/types";
import { Amount, EmptyBlock, ErrorBlock, Instant, LoadingBlock, ModeBadge, StateBadge, Term } from "./MarketParts";
import styles from "./market.module.css";

type Filters = { q: string; mode: string; currency: string; state: string; sort: NonNullable<MarketplaceQuery["sort"]> };
const INITIAL: Filters = { q: "", mode: "", currency: "", state: "", sort: "newest" };

export function OpportunityCard({ item, href }: { item: Opportunity; href: string }) {
  const { t } = useTranslation("market");
  return (
    <article className={styles.card}>
      <header className={styles.cardHeader}>
        <h3 className={styles.cardTitle}>
          <Link href={href}><bdi>{item.title || t("market:untitled")}</bdi></Link>
        </h3>
        <div className={styles.badges}>
          <ModeBadge mode={item.mode} />
          <StateBadge state={item.state} />
          {item.isRemainder ? <span className={`${styles.badge} ${styles.tone_neutral}`}>{t("market:remainder")}</span> : null}
        </div>
      </header>
      <dl className={styles.terms}>
        <Term label={t("market:fields.quantityCap")}><Amount value={item.quantityCap} unit={item.quantityUnit} /></Term>
        <Term label={t("market:fields.basePrice")}><Amount value={item.basePrice} unit={item.transactionCurrency} /></Term>
        <Term label={t("market:fields.startTime")}><Instant iso={item.startTime} /></Term>
        <Term label={t("market:fields.endTime")}><Instant iso={item.endTime} /></Term>
      </dl>
    </article>
  );
}

/** M02 Marketplace: published and active opportunities with filters, sort and paging. */
export function MarketplaceList() {
  const { t } = useTranslation("market");
  const router = useRouter();
  const [filters, setFilters] = useState<Filters>(INITIAL);
  const [applied, setApplied] = useState<Filters>(INITIAL);
  const [items, setItems] = useState<Opportunity[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = useRef(0);

  const load = useCallback(async (query: Filters, after: string | null) => {
    const id = ++run.current;
    if (after) setLoadingMore(true);
    else setLoading(true);
    try {
      const page = await marketApi.listMarketplace({ ...query, cursor: after, limit: 12 });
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
    void load(applied, null);
  }, [applied, load]);

  const filtered = JSON.stringify(applied) !== JSON.stringify(INITIAL);

  return (
    <div className={styles.stack}>
      <form
        className={styles.filters}
        role="search"
        aria-label={t("market:filters.label")}
        onSubmit={(event) => {
          event.preventDefault();
          setApplied(filters);
        }}
      >
        <label className={styles.control}>
          <span>{t("market:filters.search")}</span>
          <input type="search" value={filters.q} maxLength={100} onChange={(e) => setFilters({ ...filters, q: e.target.value })} />
        </label>
        <label className={styles.control}>
          <span>{t("market:filters.mode")}</span>
          <select value={filters.mode} onChange={(e) => setFilters({ ...filters, mode: e.target.value })}>
            <option value="">{t("market:filters.all")}</option>
            <option value="auction">{t("market:mode.auction")}</option>
            <option value="tender">{t("market:mode.tender")}</option>
          </select>
        </label>
        <label className={styles.control}>
          <span>{t("market:filters.state")}</span>
          <select value={filters.state} onChange={(e) => setFilters({ ...filters, state: e.target.value })}>
            <option value="">{t("market:filters.openStates")}</option>
            <option value="Published">{t("market:state.Published")}</option>
            <option value="Active">{t("market:state.Active")}</option>
          </select>
        </label>
        <label className={styles.control}>
          <span>{t("market:filters.currency")}</span>
          <input
            className="ltr-isolate"
            value={filters.currency}
            maxLength={3}
            placeholder="IRR"
            onChange={(e) => setFilters({ ...filters, currency: e.target.value.toUpperCase() })}
          />
        </label>
        <label className={styles.control}>
          <span>{t("market:filters.sort")}</span>
          <select value={filters.sort} onChange={(e) => setFilters({ ...filters, sort: e.target.value as Filters["sort"] })}>
            <option value="newest">{t("market:sort.newest")}</option>
            <option value="ending_soon">{t("market:sort.ending_soon")}</option>
            <option value="starting_soon">{t("market:sort.starting_soon")}</option>
          </select>
        </label>
        <div className={styles.filterActions}>
          <Button type="submit">{t("market:filters.apply")}</Button>
          {filtered ? (
            <Button
              variant="tertiary"
              onClick={() => {
                setFilters(INITIAL);
                setApplied(INITIAL);
              }}
            >
              {t("market:filters.clear")}
            </Button>
          ) : null}
        </div>
      </form>

      {loading ? <LoadingBlock label={t("market:loading")} /> : null}
      {!loading && error ? <ErrorBlock error={error} onRetry={() => void load(applied, null)} /> : null}
      {!loading && !error && items.length === 0 ? (
        <EmptyBlock
          title={t(filtered ? "market:marketplace.noMatchTitle" : "market:marketplace.emptyTitle")}
          body={t(filtered ? "market:marketplace.noMatchBody" : "market:marketplace.emptyBody")}
        />
      ) : null}
      {!loading && !error && items.length > 0 ? (
        <>
          <div className={styles.grid} aria-live="polite">
            {items.map((item) => <OpportunityCard key={item.opportunityId} item={item} href={`/market/${item.opportunityId}`} />)}
          </div>
          {cursor ? (
            <div className={styles.center}>
              <Button variant="secondary" loading={loadingMore} onClick={() => void load(applied, cursor)}>
                {t("market:actions.loadMore")}
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
