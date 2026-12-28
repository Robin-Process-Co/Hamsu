import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import { useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { MarketFilterTabs, marketTabPanel } from "../../../components/marketplace/MarketFilterTabs";
import { MarketGate } from "../../../components/marketplace/MarketGate";
import { MarketSectionLinks } from "../../../components/marketplace/MarketSectionLinks";
import styles from "../../../components/marketplace/marketplace.module.css";
import { Button } from "../../../components/ui/Button";
import records from "../../../components/ui/Records.module.css";
import { Status, type StatusTone } from "../../../components/ui/Status";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { COMPETITION_OUTCOME_LABELS, COMPETITION_PHASES, COMPETITION_PHASE_LABELS, MARKET_REASON_LABELS, MODE_LABELS, labelOf, marketNumber, marketTs, shortId } from "../../../lib/market-admin-labels";
import { useMarketCapabilities, useMarketLoad } from "../../../lib/use-market-admin";

type Item = {
  opportunityId: string;
  title: string | null;
  quantityCap: string | null;
  quantityUnit: string | null;
  mode: string;
  transactionCurrency: string;
  startTime: string;
  endTime: string;
  phase: string;
  outcome: string | null;
  holdReason: string | null;
  activeOfferCount: number;
  liveAllocationCount: number;
};

type Page = { items: Item[]; nextCursor: string | null };

const VIEWS = [{ value: "", label: "همه" }, ...COMPETITION_PHASES.map((p) => ({ value: p as string, label: COMPETITION_PHASE_LABELS[p] }))];

function toneOf(item: Item): StatusTone {
  if (item.holdReason) return "unsure";
  if (item.phase === "cancelled" || item.outcome === "closed_no_winner") return "bad";
  return item.phase === "open" || item.outcome === "closed_allocated" ? "good" : "wait";
}

function CompetitionTable() {
  const router = useRouter();
  // The chosen view lives in the address, so a reload or the back button keeps it.
  const raw = router.query.phase;
  const phase = typeof raw === "string" && (COMPETITION_PHASES as readonly string[]).includes(raw) ? raw : "";
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors[cursors.length - 1];
  // Eight per page keeps the phone view to a few screens; the pager below loads the next eight.
  const params = new URLSearchParams({ limit: "8" });
  if (phase) params.set("phase", phase);
  if (cursor) params.set("cursor", cursor);
  const query = params.toString();
  const { data, loading, error } = useMarketLoad<Page>(`/competitions?${query}`);

  function choose(next: string) {
    setCursors([]);
    void router.replace({ pathname: router.pathname, query: next ? { phase: next } : {} }, undefined, { shallow: true });
  }

  return (
    <>
      <div className={styles.toolbar}>
        <MarketFilterTabs label="مرحلهٔ رقابت" options={VIEWS} value={phase} onChange={choose} idPrefix="phase" />
      </div>
      <div {...marketTabPanel("phase", VIEWS, phase)} className={styles.tabPanel}>
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      {loading ? <p className={styles.muted} role="status">در حال بارگذاری…</p> : null}
      {!loading && !error && data && data.items.length === 0 ? <p className={styles.muted}>رقابتی در این مرحله وجود ندارد.</p> : null}
      {data && data.items.length > 0 ? (
        <div className={records.wrap} role="region" aria-label="فهرست رقابت‌ها" tabIndex={0}>
          <table className={records.table} role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col">رقابت</th>
                <th role="columnheader" scope="col">مرحله</th>
                <th role="columnheader" scope="col">پیشنهاد فعال</th>
                <th role="columnheader" scope="col">تخصیص جاری</th>
                <th role="columnheader" scope="col">زمان</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {data.items.map((item) => (
                <tr role="row" key={item.opportunityId} className={records.row}>
                  <td role="cell">
                    <Link className={records.name} href={`/marketplace/competitions/${item.opportunityId}`} title={item.opportunityId}>
                      <bdi>{item.title || `بدون عنوان (${shortId(item.opportunityId)})`}</bdi>
                    </Link>
                    <span className={records.sub}>
                      {labelOf(MODE_LABELS, item.mode)}، {marketNumber(item.quantityCap)}{item.quantityUnit ? ` ${item.quantityUnit}` : ""}، ارز <bdi dir="ltr">{item.transactionCurrency}</bdi>
                    </span>
                  </td>
                  <td role="cell">
                    <Status tone={toneOf(item)}>
                      {item.phase === "closed" && item.outcome ? labelOf(COMPETITION_OUTCOME_LABELS, item.outcome) : labelOf(COMPETITION_PHASE_LABELS, item.phase)}
                    </Status>
                    {item.holdReason ? <span className={records.sub}>نهایی‌سازی متوقف است: {labelOf(MARKET_REASON_LABELS, item.holdReason)}</span> : null}
                  </td>
                  <td role="cell"><span className={records.phoneLabel}>پیشنهاد فعال: </span>{marketNumber(item.activeOfferCount)}</td>
                  <td role="cell"><span className={records.phoneLabel}>تخصیص جاری: </span>{marketNumber(item.liveAllocationCount)}</td>
                  <td role="cell">
                    پایان: {marketTs(item.endTime)}
                    <span className={records.sub}>شروع: {marketTs(item.startTime)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      </div>
      {cursors.length > 0 || data?.nextCursor ? (
      <div className={styles.actions}>
        <Button variant="secondary" disabled={cursors.length === 0 || loading} onClick={() => setCursors((c) => c.slice(0, -1))}>
          قبلی
        </Button>
        <Button
          variant="secondary"
          disabled={!data?.nextCursor || loading}
          onClick={() => data?.nextCursor && setCursors((c) => [...c, data.nextCursor as string])}
        >
          بعدی
        </Button>
      </div>
      ) : null}
    </>
  );
}

export default function MarketCompetitionsPage() {
  const { capabilities, error } = useMarketCapabilities();
  return (
    <>
      <Head>
        <title>رقابت‌ها · همسو ادمین</title>
      </Head>
      <AdminShell title="رقابت‌ها و تخصیص" support="رتبه‌بندی، تخصیص و صورت‌حساب کارمزد هر رقابت را از صفحهٔ خودش ببینید.">
        <MarketSectionLinks current="competitions" />
        <MarketGate command="competition.view" capabilities={capabilities} error={error}>
          <CompetitionTable />
        </MarketGate>
      </AdminShell>
    </>
  );
}
