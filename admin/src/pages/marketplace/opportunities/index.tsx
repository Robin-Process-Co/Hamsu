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
import { SelectInput } from "../../../components/ui/Field";
import records from "../../../components/ui/Records.module.css";
import { Status } from "../../../components/ui/Status";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { MODE_LABELS, OPPORTUNITY_STATES, OPPORTUNITY_STATE_LABELS, OPPORTUNITY_STATE_TONES, labelOf, marketTs, shortId } from "../../../lib/market-admin-labels";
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
  needsAction?: string | null;
};

type Page = { items: Item[]; nextCursor: string | null };

const QUEUE = "Pending approval";
/** Published, its end time passed, never started: it waits for an operator to cancel it (TD-014). */
const PAST_END = "unactivated_past_end";
const VIEWS = [{ value: QUEUE, label: "صف تأیید" }, { value: PAST_END, label: "در انتظار لغو" }, { value: "", label: "همهٔ فرصت‌ها" }];

function OpportunityTable() {
  const router = useRouter();
  // The view lives in the address, so a reload or the back button keeps it. The queue is the default.
  const raw = router.query.state;
  const pastEnd = router.query.attention === PAST_END;
  const state = pastEnd || raw === "all" ? "" : typeof raw === "string" && (OPPORTUNITY_STATES as readonly string[]).includes(raw) ? raw : QUEUE;
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors[cursors.length - 1];
  const params = new URLSearchParams();
  if (state) params.set("state", state);
  if (pastEnd) params.set("attention", PAST_END);
  if (cursor) params.set("cursor", cursor);
  const query = params.toString();
  const { data, loading, error } = useMarketLoad<Page>(`/opportunities${query ? `?${query}` : ""}`);
  const view = pastEnd ? PAST_END : state === QUEUE ? QUEUE : "";

  function choose(next: string) {
    setCursors([]);
    void router.replace({ pathname: router.pathname, query: next === QUEUE ? {} : next === PAST_END ? { attention: PAST_END } : { state: next || "all" } }, undefined, { shallow: true });
  }

  return (
    <>
      <div className={styles.toolbar}>
        <MarketFilterTabs label="نمای فهرست" options={VIEWS} value={view} onChange={choose} idPrefix="view" />
        {pastEnd ? null : (
          <div className={styles.toolbarField}>
            <SelectInput label="وضعیت فرصت" value={state} onChange={(event) => choose(event.target.value)}>
              <option value="">همهٔ وضعیت‌ها</option>
              {OPPORTUNITY_STATES.map((s) => <option key={s} value={s}>{OPPORTUNITY_STATE_LABELS[s]}</option>)}
            </SelectInput>
          </div>
        )}
      </div>
      <div {...marketTabPanel("view", VIEWS, view)} className={styles.tabPanel}>
      {pastEnd ? <p className={styles.muted}>زمان پایان این فرصت‌ها گذشته و رقابتشان هیچ‌گاه آغاز نشده است. خودبه‌خود لغو نمی‌شوند؛ هر کدام را باز کنید و لغو مدیریتی را با دلیل ثبت کنید.</p> : null}
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      {loading ? <p className={styles.muted} role="status">در حال بارگذاری…</p> : null}
      {!loading && !error && data && data.items.length === 0 ? (
        <p className={styles.muted}>{pastEnd ? "فرصتی در انتظار لغو نیست." : state === QUEUE ? "فرصتی در انتظار تأیید نیست." : "موردی با این وضعیت وجود ندارد."}</p>
      ) : null}
      {data && data.items.length > 0 ? (
        <div className={records.wrap} role="region" aria-label="فهرست فرصت‌ها" tabIndex={0}>
          <table className={records.table} role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col">فرصت</th>
                <th role="columnheader" scope="col">وضعیت</th>
                <th role="columnheader" scope="col">شروع</th>
                <th role="columnheader" scope="col">پایان</th>
                <th role="columnheader" scope="col">برگزارکننده</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {data.items.map((item) => (
                <tr role="row" key={item.opportunityId} className={records.row}>
                  <td role="cell">
                    <Link className={records.name} href={`/marketplace/opportunities/${item.opportunityId}`}><bdi>{item.title || "بدون عنوان"}</bdi></Link>
                    <span className={records.sub}>
                      {labelOf(MODE_LABELS, item.mode)}
                      {item.transactionCurrency ? <>، ارز <bdi dir="ltr">{item.transactionCurrency}</bdi></> : null}
                      {item.isRemainder ? "، باقی‌ماندهٔ یک فرصت دیگر" : null}
                    </span>
                  </td>
                  <td role="cell">
                    <Status tone={OPPORTUNITY_STATE_TONES[item.state] ?? "wait"}>{labelOf(OPPORTUNITY_STATE_LABELS, item.state)}</Status>
                    {item.needsAction === PAST_END && !pastEnd ? <span className={records.sub}>آغاز نشده، در انتظار لغو</span> : null}
                  </td>
                  <td role="cell"><span className={records.phoneLabel}>شروع: </span>{marketTs(item.startTime)}</td>
                  <td role="cell"><span className={records.phoneLabel}>پایان: </span>{marketTs(item.endTime)}</td>
                  <td role="cell"><span className={records.phoneLabel}>برگزارکننده: </span><bdi dir="ltr" title={item.organizerPartyId}>{shortId(item.organizerPartyId)}</bdi></td>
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

export default function MarketOpportunitiesPage() {
  const { capabilities, error } = useMarketCapabilities();
  return (
    <>
      <Head>
        <title>فرصت‌های بازار · همسو ادمین</title>
      </Head>
      <AdminShell
        title="فرصت‌های بازار"
        support="فرصت‌هایی که منتظر تأیید انتشارند، و همهٔ فرصت‌های دیگر."
      >
        <MarketSectionLinks current="opportunities" />
        <MarketGate command="opportunity.review" capabilities={capabilities} error={error}>
          <OpportunityTable />
        </MarketGate>
      </AdminShell>
    </>
  );
}
