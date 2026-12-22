import Head from "next/head";
import Link from "next/link";
import { useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { MarketGate } from "../../../components/marketplace/MarketGate";
import { MarketSectionLinks } from "../../../components/marketplace/MarketSectionLinks";
import styles from "../../../components/marketplace/marketplace.module.css";
import { Button } from "../../../components/ui/Button";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { COMPETITION_PHASES, COMPETITION_PHASE_LABELS, MARKET_REASON_LABELS, MODE_LABELS, labelOf, marketNumber, marketTs, shortId } from "../../../lib/market-admin-labels";
import { useMarketCapabilities, useMarketLoad } from "../../../lib/use-market-admin";

type Item = {
  opportunityId: string;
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

function CompetitionTable() {
  const [phase, setPhase] = useState("");
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors[cursors.length - 1];
  const params = new URLSearchParams();
  if (phase) params.set("phase", phase);
  if (cursor) params.set("cursor", cursor);
  const query = params.toString();
  const { data, loading, error } = useMarketLoad<Page>(`/competitions${query ? `?${query}` : ""}`);

  return (
    <>
      <div className={styles.filters} role="group" aria-label="مرحله‌ی رقابت">
        <button type="button" className={styles.filter} aria-pressed={phase === ""} onClick={() => { setPhase(""); setCursors([]); }}>
          همه
        </button>
        {COMPETITION_PHASES.map((p) => (
          <button key={p} type="button" className={styles.filter} aria-pressed={phase === p} onClick={() => { setPhase(p); setCursors([]); }}>
            {COMPETITION_PHASE_LABELS[p]}
          </button>
        ))}
      </div>
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      {loading ? <p className={styles.muted} role="status">در حال بارگذاری…</p> : null}
      {!loading && !error && data && data.items.length === 0 ? <p className={styles.muted}>رقابتی در این مرحله وجود ندارد.</p> : null}
      {data && data.items.length > 0 ? (
        <div className={styles.tableWrap} role="region" aria-label="فهرست رقابت‌ها" tabIndex={0}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">شناسه</th>
                <th scope="col">مرحله</th>
                <th scope="col">نوع</th>
                <th scope="col">ارز</th>
                <th scope="col">شروع</th>
                <th scope="col">پایان</th>
                <th scope="col">پیشنهاد فعال</th>
                <th scope="col">تخصیص جاری</th>
                <th scope="col">توقف نهایی‌سازی</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.opportunityId}>
                  <td className={styles.mono}>
                    <Link href={`/marketplace/competitions/${item.opportunityId}`} title={item.opportunityId}>{shortId(item.opportunityId)}</Link>
                  </td>
                  <td>{labelOf(COMPETITION_PHASE_LABELS, item.phase)}</td>
                  <td>{labelOf(MODE_LABELS, item.mode)}</td>
                  <td>{item.transactionCurrency}</td>
                  <td>{marketTs(item.startTime)}</td>
                  <td>{marketTs(item.endTime)}</td>
                  <td className={styles.num}>{marketNumber(item.activeOfferCount)}</td>
                  <td className={styles.num}>{marketNumber(item.liveAllocationCount)}</td>
                  <td>{labelOf(MARKET_REASON_LABELS, item.holdReason)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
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
