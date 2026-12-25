import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next/pages";
import { signInPath } from "@/lib/auth/sessionHold";
import { Button } from "@/components/ui/Button";
import { isMarketApiError, marketApi, type MarketplaceQuery } from "@/lib/market/api";
import { MARKET_COMMANDS_ENABLED } from "@/lib/market/flag";
import { labelOf, productName } from "@/lib/market/catalog";
import { formatInteger } from "@/lib/market/decimal";
import type { Opportunity } from "@/lib/market/types";
import { Amount, EmptyBlock, ErrorBlock, Instant, LoadingBlock, ModeBadge, StateBadge, TimeLeft } from "./MarketParts";
import styles from "./market.module.css";

type Filters = { q: string; mode: string; currency: string; state: string; sort: NonNullable<MarketplaceQuery["sort"]> };
const INITIAL: Filters = { q: "", mode: "", currency: "", state: "", sort: "newest" };
const SORTS = ["newest", "ending_soon", "starting_soon"] as const;

/** Filters live in the address, so a reload, the back button or a shared link keeps them. */
export function filtersFromQuery(query: Record<string, string | string[] | undefined>): Filters {
  const one = (key: string) => (typeof query[key] === "string" ? (query[key] as string) : "");
  const currency = one("currency").toUpperCase();
  return {
    q: one("q").slice(0, 100),
    mode: ["auction", "tender"].includes(one("mode")) ? one("mode") : "",
    currency: /^[A-Z]{3}$/.test(currency) ? currency : "",
    state: ["Published", "Active"].includes(one("state")) ? one("state") : "",
    sort: (SORTS as readonly string[]).includes(one("sort")) ? (one("sort") as Filters["sort"]) : "newest",
  };
}

function toQuery(filters: Filters): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(filters)) {
    if (value && value !== INITIAL[key as keyof Filters]) out[key] = value;
  }
  return out;
}

type CardProps = {
  item: Opportunity;
  href: string;
  /** True in the organizer's own list, where the card leads to management. */
  manage?: boolean;
};

export function OpportunityCard({ item, href, manage = false }: CardProps) {
  const { t } = useTranslation("market");
  const { locale = "fa" } = useRouter();
  const title = item.title || t("market:untitled");
  const action = !MARKET_COMMANDS_ENABLED ? "market:actions.viewTerms"
    : manage
    ? item.state === "Draft" ? "market:actions.continueDraft" : "market:actions.manage"
    : item.viewerIsOrganizer ? "market:actions.viewTerms"
    : item.state === "Active" ? "market:actions.viewAndCompete" : "market:actions.viewTerms";
  return (
    <article className={styles.card} data-mode={item.mode ?? undefined}>
      <header className={styles.cardHeader}>
        <div className={styles.badges}>
          <ModeBadge mode={item.mode} />
          <StateBadge state={item.state} />
          {item.isRemainder ? <span className={`${styles.badge} ${styles.tone_neutral}`}>{t("market:remainder")}</span> : null}
          {!manage && item.viewerIsOrganizer ? <span className={`${styles.badge} ${styles.tone_neutral}`}>{t("market:yours")}</span> : null}
        </div>
        <h3 className={styles.cardTitle}>
          <Link href={href}><bdi>{title}</bdi></Link>
        </h3>
        {item.specification ? (
          <p className={styles.cardProduct}>
            <bdi>
              {[labelOf(item.specification.category, locale), item.specification.product ? productName(item.specification.product, locale) : ""]
                .filter(Boolean).join(" · ")}
            </bdi>
          </p>
        ) : null}
        {item.mode ? <p className={styles.note}>{t(`market:modeHint.${item.mode}`)}</p> : null}
      </header>
      <dl className={styles.figures}>
        <div>
          <dt>{t("market:fields.quantityCap")}</dt>
          <dd><Amount value={item.quantityCap} unit={item.quantityUnit} /></dd>
        </div>
        <div>
          <dt>{t("market:fields.basePrice")}</dt>
          <dd>{item.basePrice ? <Amount value={item.basePrice} unit={item.priceUnit ?? item.transactionCurrency} /> : "—"}</dd>
        </div>
      </dl>
      {item.deliveryCity || item.deliveryCountry ? (
        <p className={styles.note}>
          {t("market:delivery.place")}: <bdi>{[item.deliveryCountry, item.deliveryCity].filter(Boolean).join(locale === "fa" ? "، " : ", ")}</bdi>
        </p>
      ) : null}
      <div className={styles.schedule}>
        {item.state === "Active" ? (
          <>
            <span>{t("market:fields.endTime")}: <Instant iso={item.endTime} /></span>
            <TimeLeft targetIso={item.endTime} label={t("market:timeLeft.toEnd")} />
          </>
        ) : item.state === "Published" ? (
          <>
            <span>{t("market:fields.startTime")}: <Instant iso={item.startTime} /></span>
            <TimeLeft targetIso={item.startTime} label={t("market:timeLeft.toStart")} />
          </>
        ) : item.startTime || item.endTime ? (
          <>
            <span>{t("market:fields.startTime")}: <Instant iso={item.startTime} /></span>
            <span>{t("market:fields.endTime")}: <Instant iso={item.endTime} /></span>
          </>
        ) : (
          <span>{t("market:schedule.notSet")}</span>
        )}
      </div>
      {/* The title already links to the same place; this one is for sighted pointer and touch use. */}
      <Link className={styles.cardAction} href={href} aria-hidden="true" tabIndex={-1}>{t(action)}</Link>
    </article>
  );
}

/** M02 Marketplace: published and active opportunities with filters, sort and paging. */
export function MarketplaceList() {
  const { t } = useTranslation("market");
  const router = useRouter();
  const routerRef = useRef(router);
  routerRef.current = router;
  const appliedKey = JSON.stringify(filtersFromQuery(router.query));
  const applied = useMemo(() => JSON.parse(appliedKey) as Filters, [appliedKey]);
  const [filters, setFilters] = useState<Filters>(applied);
  const [panelOpen, setPanelOpen] = useState(false);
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
        void routerRef.current.replace(signInPath());
        return;
      }
      setError(err);
    } finally {
      if (id === run.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!router.isReady) return;
    setFilters(applied);
    void load(applied, null);
  }, [applied, load, router.isReady]);

  function apply(next: Filters) {
    setFilters(next);
    void router.replace({ pathname: router.pathname, query: toQuery(next) }, undefined, { shallow: true, scroll: false });
  }

  const activeCount = Object.keys(toQuery(applied)).filter((key) => key !== "sort").length;
  const filtered = activeCount > 0;

  return (
    <div className={styles.stack}>
      <form
        className={styles.filterBar}
        role="search"
        aria-label={t("market:filters.label")}
        onSubmit={(event) => {
          event.preventDefault();
          apply(filters);
        }}
      >
        {/* The type is the first decision a visitor makes, so it applies at once. */}
        <fieldset className={styles.segments}>
          <legend className="visually-hidden">{t("market:filters.mode")}</legend>
          {["", "auction", "tender"].map((mode) => (
            <label key={mode || "all"} className={styles.segment} data-mode={mode || undefined}>
              <input type="radio" name="mode" value={mode} checked={filters.mode === mode} onChange={() => apply({ ...filters, mode })} />
              <span>{mode ? t(`market:modePlural.${mode}`) : t("market:filters.allTypes")}</span>
            </label>
          ))}
        </fieldset>
        <div className={styles.searchRow}>
          <label className={styles.control}>
            <span>{t("market:filters.search")}</span>
            <input type="search" value={filters.q} maxLength={100} onChange={(e) => setFilters({ ...filters, q: e.target.value })} />
          </label>
          <button
            type="button"
            className={styles.filterToggle}
            aria-expanded={panelOpen}
            aria-controls="market-more-filters"
            onClick={() => setPanelOpen((open) => !open)}
          >
            {t("market:filters.more")}
          </button>
        </div>
        <div id="market-more-filters" className={styles.filterPanel} data-open={panelOpen}>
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
            <select value={filters.sort} onChange={(e) => apply({ ...filters, sort: e.target.value as Filters["sort"] })}>
              {SORTS.map((sort) => <option key={sort} value={sort}>{t(`market:sort.${sort}`)}</option>)}
            </select>
          </label>
        </div>
        <div className={styles.filterActions}>
          <Button type="submit">{t("market:filters.apply")}</Button>
          {filtered ? <Button variant="tertiary" onClick={() => apply({ ...INITIAL, sort: applied.sort })}>{t("market:filters.clear")}</Button> : null}
          <span className={styles.note} role="status">
            {filtered ? t("market:filters.activeFilters", { n: formatInteger(activeCount, router.locale ?? "fa") }) : ""}
          </span>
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
          <div className={styles.grid}>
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
