import Head from "next/head";
import Link from "next/link";
import { AdminShell } from "../../../components/AdminShell";
import { MarketGate } from "../../../components/marketplace/MarketGate";
import { MarketSectionLinks } from "../../../components/marketplace/MarketSectionLinks";
import styles from "../../../components/marketplace/marketplace.module.css";
import { Button } from "../../../components/ui/Button";
import records from "../../../components/ui/Records.module.css";
import { Status } from "../../../components/ui/Status";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { TabPanel, Tabs } from "../../../components/ui/Tabs";
import {
  OPENING_REASON_LABELS, REVIEW_LIST_LIMIT, REVIEW_STATE_LABELS, REVIEW_STATE_TONES, isOpenCase, parseReviewList, remainingWords,
} from "../../../lib/confirmation-review-view";
import { labelOf, marketTs, shortId } from "../../../lib/market-admin-labels";
import { useAdminRead } from "../../../lib/use-admin-read";
import { useMarketCapabilities } from "../../../lib/use-market-admin";
import { usePageTab } from "../../../lib/use-page-tab";

const TITLE = "بررسی تأیید نتیجه";
const VIEWS = ["open", "closed"] as const;
const LABELS = { open: "باز", closed: "بسته‌شده" };
const WORDS = { forbidden: "مجوز این بخش برای حساب شما ثبت نشده است.", missing: "فهرست پیدا نشد." };

function Cases({ view }: { view: (typeof VIEWS)[number] }) {
  const closed = view === "closed";
  const { data, failed, load } = useAdminRead(`/api/marketplace/result-confirmations${closed ? "?includeClosed=true" : ""}`, parseReviewList, WORDS);
  const items = data?.filter((item) => isOpenCase(item) !== closed) ?? null;
  return (
    <div className={styles.stack}>
      {failed ? (
        <>
          <StatusBanner tone="error">{failed}{data ? " آنچه می‌بینید از خواندن قبلی است." : ""}</StatusBanner>
          <div><Button variant="secondary" onClick={() => void load()}>خواندن دوباره</Button></div>
        </>
      ) : null}
      {!data && !failed ? <p role="status">در حال بارگذاری…</p> : null}
      {data && data.length >= REVIEW_LIST_LIMIT ? <StatusBanner tone="warning">پرونده‌ها بیش از این‌اند و همهٔ آن‌ها در این فهرست نیامده است.</StatusBanner> : null}
      {items?.length === 0 ? <p className={styles.muted}>{closed ? "هنوز پرونده‌ای بسته نشده است." : "پرونده‌ای برای بررسی نیست."}</p> : null}
      {items && items.length > 0 ? (
        <div className={records.wrap}>
          <table className={records.table} role="table" aria-label={`${TITLE}، ${LABELS[view]}`}>
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col">تخصیص</th>
                <th role="columnheader" scope="col">وضعیت</th>
                <th role="columnheader" scope="col">سقف زمان بررسی</th>
                {closed ? null : <th role="columnheader" scope="col">زمان مانده</th>}
              </tr>
            </thead>
            <tbody role="rowgroup">
              {items.map((item) => (
                <tr key={item.allocationId} role="row" className={records.row}>
                  <td role="cell">
                    <Link className={records.name} href={`/marketplace/result-confirmations/${item.allocationId}`} title={item.allocationId}>
                      تخصیص <bdi dir="ltr">{shortId(item.allocationId)}</bdi>
                    </Link>
                    <span className={records.sub}>{labelOf(OPENING_REASON_LABELS, item.openingReason)}</span>
                  </td>
                  <td role="cell"><Status tone={REVIEW_STATE_TONES[item.state]}>{REVIEW_STATE_LABELS[item.state]}</Status></td>
                  <td role="cell"><span className={records.phoneLabel}>سقف زمان بررسی: </span>{marketTs(item.limitAt)}</td>
                  {closed ? null : <td role="cell"><span className={records.phoneLabel}>زمان مانده: </span>{remainingWords(item.remainingSeconds)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

function Lists() {
  const [view, setView] = usePageTab(VIEWS, "open");
  return (
    <>
      <Tabs items={VIEWS.map((id) => ({ id, label: LABELS[id] }))} value={view} onChange={setView} label={TITLE} idBase="reviews" />
      {VIEWS.map((id) => <TabPanel key={id} idBase="reviews" id={id} active={view === id} lazy><Cases view={id} /></TabPanel>)}
    </>
  );
}

/** Results that were not confirmed in time and wait for a reviewer (D-323). */
export default function ConfirmationReviewsPage() {
  const { capabilities, error } = useMarketCapabilities();
  return (
    <>
      <Head>
        <title>{`${TITLE} · همسو ادمین`}</title>
      </Head>
      <AdminShell title={TITLE} support="نتیجه‌هایی که در مهلت خود تأیید نشده‌اند و باید بررسی شوند.">
        <MarketSectionLinks current="confirmations" />
        <MarketGate command="result_confirmation.view" capabilities={capabilities} error={error}>
          <Lists />
        </MarketGate>
      </AdminShell>
    </>
  );
}
