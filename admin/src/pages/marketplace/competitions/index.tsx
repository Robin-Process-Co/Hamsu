import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import { useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { MarketFilterTabs, selectedTabId } from "../../../components/marketplace/MarketFilterTabs";
import { MarketGate } from "../../../components/marketplace/MarketGate";
import { MarketSectionLinks } from "../../../components/marketplace/MarketSectionLinks";
import { RowToggleCell, useRowDetails } from "../../../components/marketplace/RowDetails";
import styles from "../../../components/marketplace/marketplace.module.css";
import { Button } from "../../../components/ui/Button";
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

function CompetitionTable() {
  const router = useRouter();
  // The chosen view lives in the address, so a reload or the back button keeps it.
  const raw = router.query.phase;
  const phase = typeof raw === "string" && (COMPETITION_PHASES as readonly string[]).includes(raw) ? raw : "";
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors[cursors.length - 1];
  const rows = useRowDetails();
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
        <MarketFilterTabs label="مرحله‌ی رقابت" options={VIEWS} value={phase} onChange={choose} panelId="competition-list" idPrefix="phase" />
      </div>
      <div id="competition-list" className={styles.tabPanel} role="tabpanel" aria-labelledby={selectedTabId("phase", VIEWS, phase)}>
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      {loading ? <p className={styles.muted} role="status">در حال بارگذاری…</p> : null}
      {!loading && !error && data && data.items.length === 0 ? <p className={styles.muted}>رقابتی در این مرحله وجود ندارد.</p> : null}
      {data && data.items.length > 0 ? (
        <div className={styles.tableWrap} role="region" aria-label="فهرست رقابت‌ها" tabIndex={0}>
          <table className={`${styles.table} ${styles.cards}`} role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col">فرصت</th>
                <th role="columnheader" scope="col">مرحله</th>
                <th role="columnheader" scope="col">نوع</th>
                <th role="columnheader" scope="col">مقدار کل</th>
                <th role="columnheader" scope="col">ارز</th>
                <th role="columnheader" scope="col">شروع</th>
                <th role="columnheader" scope="col">پایان</th>
                <th role="columnheader" scope="col">پیشنهاد فعال</th>
                <th role="columnheader" scope="col">تخصیص جاری</th>
                <th role="columnheader" scope="col">توقف نهایی‌سازی</th>
                <th role="columnheader" scope="col" className={styles.toggleCell}>جزئیات</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {data.items.map((item) => (
                <tr role="row" key={item.opportunityId} data-open={rows.isOpen(item.opportunityId)}>
                  <td role="cell" className={`${styles.wrap} ${styles.cardTitle}`}>
                    <Link href={`/marketplace/competitions/${item.opportunityId}`} title={item.opportunityId}>
                      <bdi>{item.title || `بدون عنوان (${shortId(item.opportunityId)})`}</bdi>
                    </Link>
                  </td>
                  <td role="cell" data-label="مرحله">
                    {item.phase === "closed" && item.outcome ? labelOf(COMPETITION_OUTCOME_LABELS, item.outcome) : labelOf(COMPETITION_PHASE_LABELS, item.phase)}
                  </td>
                  <td role="cell" data-label="نوع" className={styles.extra}>{labelOf(MODE_LABELS, item.mode)}</td>
                  <td role="cell" data-label="مقدار کل" className={styles.num}>
                    {marketNumber(item.quantityCap)}{item.quantityUnit ? ` ${item.quantityUnit}` : ""}
                  </td>
                  <td role="cell" data-label="ارز" className={styles.extra}>{item.transactionCurrency}</td>
                  <td role="cell" data-label="شروع" className={styles.extra}>{marketTs(item.startTime)}</td>
                  <td role="cell" data-label="پایان">{marketTs(item.endTime)}</td>
                  <td role="cell" data-label="پیشنهاد فعال" className={styles.num}>{marketNumber(item.activeOfferCount)}</td>
                  <td role="cell" data-label="تخصیص جاری" className={`${styles.num} ${styles.extra}`}>{marketNumber(item.liveAllocationCount)}</td>
                  <td role="cell" data-label="توقف نهایی‌سازی" className={item.holdReason ? undefined : styles.extra}>
                    {labelOf(MARKET_REASON_LABELS, item.holdReason)}
                  </td>
                  <RowToggleCell
                    open={rows.isOpen(item.opportunityId)}
                    onToggle={() => rows.toggle(item.opportunityId)}
                    subject={item.title || shortId(item.opportunityId)}
                  />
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
          صفحه‌ی قبل
        </Button>
        <Button
          variant="secondary"
          disabled={!data?.nextCursor || loading}
          onClick={() => data?.nextCursor && setCursors((c) => [...c, data.nextCursor as string])}
        >
          صفحه‌ی بعد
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
      <AdminShell title="رقابت‌ها و تخصیص" support="پایش رقابت‌ها، رتبه‌بندی، تخصیص‌ها و صورت‌حساب‌های کارمزد.">
        <MarketSectionLinks current="competitions" />
        <MarketGate command="competition.view" capabilities={capabilities} error={error}>
          <CompetitionTable />
        </MarketGate>
      </AdminShell>
    </>
  );
}
