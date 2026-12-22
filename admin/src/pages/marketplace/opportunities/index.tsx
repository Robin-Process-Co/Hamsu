import Head from "next/head";
import Link from "next/link";
import { useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { MarketGate } from "../../../components/marketplace/MarketGate";
import { MarketSectionLinks } from "../../../components/marketplace/MarketSectionLinks";
import styles from "../../../components/marketplace/marketplace.module.css";
import { Button } from "../../../components/ui/Button";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { MODE_LABELS, OPPORTUNITY_STATES, OPPORTUNITY_STATE_LABELS, labelOf, marketTs, shortId } from "../../../lib/market-admin-labels";
import { useMarketCapabilities, useMarketLoad } from "../../../lib/use-market-admin";

type Item = {
  opportunityId: string;
  title: string | null;
  state: string;
  mode: string;
  transactionCurrency: string | null;
  startTime: string | null;
  endTime: string | null;
  organizerPartyId: string;
  isRemainder: boolean;
};

type Page = { items: Item[]; nextCursor: string | null };

function OpportunityTable() {
  const [state, setState] = useState("Pending approval");
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors[cursors.length - 1];
  const params = new URLSearchParams();
  if (state) params.set("state", state);
  if (cursor) params.set("cursor", cursor);
  const query = params.toString();
  const { data, loading, error } = useMarketLoad<Page>(`/opportunities${query ? `?${query}` : ""}`);

  return (
    <>
      <div className={styles.filters} role="group" aria-label="وضعیت فرصت">
        <button type="button" className={styles.filter} aria-pressed={state === ""} onClick={() => { setState(""); setCursors([]); }}>
          همه
        </button>
        {OPPORTUNITY_STATES.map((s) => (
          <button key={s} type="button" className={styles.filter} aria-pressed={state === s} onClick={() => { setState(s); setCursors([]); }}>
            {OPPORTUNITY_STATE_LABELS[s]}
          </button>
        ))}
      </div>
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      {loading ? <p className={styles.muted} role="status">در حال بارگذاری…</p> : null}
      {!loading && !error && data && data.items.length === 0 ? (
        <p className={styles.muted}>موردی با این وضعیت وجود ندارد.</p>
      ) : null}
      {data && data.items.length > 0 ? (
        <div className={styles.tableWrap} role="region" aria-label="فهرست فرصت‌ها" tabIndex={0}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">عنوان</th>
                <th scope="col">وضعیت</th>
                <th scope="col">نوع</th>
                <th scope="col">ارز</th>
                <th scope="col">شروع</th>
                <th scope="col">پایان</th>
                <th scope="col">شناسه‌ی برگزارکننده</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.opportunityId}>
                  <td>
                    <Link href={`/marketplace/opportunities/${item.opportunityId}`}>{item.title || "بدون عنوان"}</Link>
                    {item.isRemainder ? <span className={styles.muted}> (باقی‌مانده)</span> : null}
                  </td>
                  <td>{labelOf(OPPORTUNITY_STATE_LABELS, item.state)}</td>
                  <td>{labelOf(MODE_LABELS, item.mode)}</td>
                  <td>{item.transactionCurrency ?? "—"}</td>
                  <td>{marketTs(item.startTime)}</td>
                  <td>{marketTs(item.endTime)}</td>
                  <td className={styles.mono} title={item.organizerPartyId}>{shortId(item.organizerPartyId)}</td>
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

export default function MarketOpportunitiesPage() {
  const { capabilities, error } = useMarketCapabilities();
  return (
    <>
      <Head>
        <title>فرصت‌های بازار · همسو ادمین</title>
      </Head>
      <AdminShell
        title="فرصت‌های بازار"
        support="نظارت بر فرصت‌ها و صف تأیید انتشار. هر تغییر از طریق سرویس بازار و با ثبت در گزارش ممیزی انجام می‌شود."
      >
        <MarketSectionLinks current="opportunities" />
        <MarketGate command="opportunity.review" capabilities={capabilities} error={error}>
          <OpportunityTable />
        </MarketGate>
      </AdminShell>
    </>
  );
}
