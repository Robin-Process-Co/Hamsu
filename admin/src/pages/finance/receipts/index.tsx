import Head from "next/head";
import Link from "next/link";
import { useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { SIGNED_OUT_NOTE } from "../../../components/RequestLists";
import styles from "../../../components/legal/legal.module.css";
import { Button } from "../../../components/ui/Button";
import records from "../../../components/ui/Records.module.css";
import { Flush, Folder, SheetBody } from "../../../components/ui/Sheet";
import { Status } from "../../../components/ui/Status";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { TabPanel, Tabs } from "../../../components/ui/Tabs";
import { useCommandHold } from "../../../lib/admin-command";
import { formatAdminDateTime } from "../../../lib/admin-date";
import { parseReceiptQueue, READ_WORDS, REVIEW_LABELS, REVIEW_STATUSES, REVIEW_TONES, shortId, type QueuedReceipt, type ReviewStatus } from "../../../lib/receipt-view";
import { useAdminAccess } from "../../../lib/use-admin-access";
import { useAdminRead } from "../../../lib/use-admin-read";
import { usePageTab } from "../../../lib/use-page-tab";

const TITLE = "رسیدهای پرداخت";
const TAB_LABELS: Record<ReviewStatus, string> = { uploaded: "در انتظار بررسی", under_review: "در حال بررسی", accepted_for_confirmation: "پذیرفته‌شده", rejected: "ردشده" };
const EMPTY: Record<ReviewStatus, string> = {
  uploaded: "رسیدی در انتظار بررسی نیست.", under_review: "رسیدی در حال بررسی نیست.", accepted_for_confirmation: "هنوز رسیدی پذیرفته نشده است.", rejected: "هنوز رسیدی رد نشده است.",
};

function Row({ receipt }: { receipt: QueuedReceipt }) {
  return (
    <tr role="row" className={records.row}>
      <td role="cell">
        <Link className={records.name} href={`/finance/receipts/${receipt.invoiceId}?group=${receipt.receiptId}`}>رسید <bdi dir="ltr">{shortId(receipt.receiptId)}</bdi></Link>
        <span className={records.sub}>صورتحساب <bdi dir="ltr" title={receipt.invoiceId}>{shortId(receipt.invoiceId)}</bdi></span>
      </td>
      <td role="cell">
        <span className={records.phoneLabel}>شمارهٔ تراکنش: </span>
        {receipt.transactionReference ? <bdi dir="ltr">{receipt.transactionReference}</bdi> : "نوشته نشده"}
        {receipt.sameReferenceCount > 0 ? <span className={records.sub}>در {receipt.sameReferenceCount.toLocaleString("fa-IR")} رسید دیگر هم آمده است</span> : null}
      </td>
      <td role="cell"><Status tone={REVIEW_TONES[receipt.reviewStatus]}>{REVIEW_LABELS[receipt.reviewStatus]}</Status></td>
      <td role="cell"><span className={records.phoneLabel}>زمان ارسال: </span>{formatAdminDateTime(receipt.uploadedAt)}</td>
    </tr>
  );
}

/** One status, page by page. A page begins after the last receipt of the one before it. */
function Queue({ status }: { status: ReviewStatus }) {
  const [starts, setStarts] = useState<string[]>([]);
  const after = starts.at(-1);
  const { data, failed, load } = useAdminRead(`/api/finance/receipts?reviewStatus=${status}${after ? `&after=${after}` : ""}`, parseReceiptQueue, READ_WORDS);
  const signedOut = useCommandHold().phase === "signed_out";
  if (signedOut) return <SheetBody><p>{SIGNED_OUT_NOTE}</p></SheetBody>;
  const next = data?.nextAfter;
  return (
    <>
      {failed || !data || data.items.length === 0 ? (
        <SheetBody>
          {failed ? (
            <>
              <StatusBanner tone="error">{failed}{data ? " آنچه می‌بینید از خواندن قبلی است." : ""}</StatusBanner>
              <div><Button variant="secondary" onClick={() => void load()}>خواندن دوباره</Button></div>
            </>
          ) : !data ? <p role="status">در حال بارگذاری…</p> : null}
          {data?.items.length === 0 ? <p>{after ? "رسید دیگری نیست." : EMPTY[status]}</p> : null}
        </SheetBody>
      ) : null}
      {data && data.items.length > 0 ? (
        <Flush>
          <div className={records.wrap}>
            <table className={records.table} role="table" aria-label={`${TITLE}، ${TAB_LABELS[status]}`}>
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">رسید</th>
                  <th role="columnheader" scope="col">شمارهٔ تراکنش</th>
                  <th role="columnheader" scope="col">وضعیت</th>
                  <th role="columnheader" scope="col">زمان ارسال</th>
                </tr>
              </thead>
              <tbody role="rowgroup">{data.items.map((receipt) => <Row key={receipt.receiptId} receipt={receipt} />)}</tbody>
            </table>
          </div>
        </Flush>
      ) : null}
      {starts.length > 0 || next ? (
        <SheetBody>
          <div className={records.confirm}>
            <Button variant="secondary" disabled={starts.length === 0} onClick={() => setStarts(starts.slice(0, -1))}>صفحهٔ قبل</Button>
            <Button variant="secondary" disabled={!next} onClick={() => { if (next) setStarts([...starts, next]); }}>صفحهٔ بعد</Button>
          </div>
        </SheetBody>
      ) : null}
    </>
  );
}

function Queues() {
  const [tab, setTab] = usePageTab(REVIEW_STATUSES, "uploaded");
  return (
    <div className={styles.stack}>
      <Folder>
        <Tabs items={REVIEW_STATUSES.map((id) => ({ id, label: TAB_LABELS[id] }))} value={tab} onChange={setTab} label={TITLE} idBase="receipts" />
        {REVIEW_STATUSES.map((id) => <TabPanel key={id} idBase="receipts" id={id} active={tab === id} lazy><Queue status={id} /></TabPanel>)}
      </Folder>
    </div>
  );
}

/** The work list of payment evidence (admin-menu.md §3.4.1). The server checks `invoice:view` for every read. */
export default function ReceiptsPage() {
  const access = useAdminAccess();
  const mayRead = access.permissions.includes("invoice:view");
  return (
    <>
      <Head>
        <title>{`${TITLE} · همسو ادمین`}</title>
      </Head>
      <AdminShell title={TITLE} support="رسیدهایی که پرداخت‌کنندگان فرستاده‌اند، از قدیمی به تازه. پذیرفتن رسید به معنی تأیید پرداخت نیست.">
        {access.phase === "ready" && !mayRead ? <StatusBanner tone="error">{READ_WORDS.forbidden}</StatusBanner> : null}
        {access.phase === "ready" && mayRead ? <Queues /> : null}
      </AdminShell>
    </>
  );
}
