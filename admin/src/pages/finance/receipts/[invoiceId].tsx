import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { ConfirmPayment } from "../../../components/finance/ConfirmPayment";
import { PaymentDifference, PaymentRecord, PaymentTerms } from "../../../components/finance/PaymentState";
import { ReceiptReview } from "../../../components/finance/ReceiptReview";
import { SIGNED_OUT_NOTE } from "../../../components/RequestLists";
import styles from "../../../components/legal/legal.module.css";
import { Button } from "../../../components/ui/Button";
import { SelectInput } from "../../../components/ui/Field";
import { Folder, Group, SheetBody, Strip, Term } from "../../../components/ui/Sheet";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { TabPanel, Tabs } from "../../../components/ui/Tabs";
import { useCommandHold } from "../../../lib/admin-command";
import { formatAdminDateTime } from "../../../lib/admin-date";
import { parseInvoiceReceipts, parsePaymentState, PAYMENT_WORDS, READ_WORDS, REVIEW_LABELS, type InvoiceReceipt, type ReasonTexts } from "../../../lib/receipt-view";
import { useAdminAccess } from "../../../lib/use-admin-access";
import { useAdminRead } from "../../../lib/use-admin-read";
import { useEditedTabs, usePageTab } from "../../../lib/use-page-tab";

const TITLE = "رسیدهای یک صورتحساب";
const TABS = ["receipts", "payment", "confirm"] as const;
const NOT_ALLOWED = "بررسی رسید و تأیید پرداخت مجوز جداگانه‌ای می‌خواهد که حساب شما ندارد.";
const count = (value: number) => value.toLocaleString("fa-IR");
type Notice = { tone: "success" | "warning"; text: string };

/** Every receipt stays mounted, so what was typed for one is still there after a look at another. */
function Receipts(props: { receipts: InvoiceReceipt[]; reasonTexts: ReasonTexts | undefined; mayDecide: boolean; onNotice: (notice: Notice | null) => void; onEdited: (name: string, edited: boolean) => void; reload: () => void }) {
  const { receipts } = props;
  const signedOut = useCommandHold().phase === "signed_out";
  const [chosen, choose] = usePageTab(receipts.map((receipt) => receipt.receiptId), receipts[0].receiptId, "group");
  return (
    <>
      {receipts.length > 1 && !signedOut ? (
        <SheetBody>
          <SelectInput label="رسید" value={chosen} onChange={(event) => choose(event.target.value)}>
            {receipts.map((receipt, index) => (
              <option key={receipt.receiptId} value={receipt.receiptId}>رسید {count(index + 1)}، {formatAdminDateTime(receipt.uploadedAt)}، {REVIEW_LABELS[receipt.reviewStatus]}</option>
            ))}
          </SelectInput>
        </SheetBody>
      ) : null}
      {receipts.map((receipt) => (
        <div key={receipt.receiptId} hidden={receipt.receiptId !== chosen} data-receipt={receipt.reviewStatus}>
          <ReceiptReview receipt={receipt} reasonTexts={props.reasonTexts} mayDecide={props.mayDecide} onNotice={props.onNotice} onEdited={props.onEdited} reload={props.reload} />
        </div>
      ))}
    </>
  );
}

function Invoice({ id, mayDecide }: { id: string; mayDecide: boolean }) {
  const { data, failed, load } = useAdminRead(`/api/finance/invoices/${encodeURIComponent(id)}/receipts`, parseInvoiceReceipts, READ_WORDS);
  const { data: payment, fresh, failed: unread, load: readPayment } = useAdminRead(`/api/finance/invoices/${encodeURIComponent(id)}/payment-state`, parsePaymentState, PAYMENT_WORDS);
  // Only the newest answer says how the records compare: an earlier one is not shown as if it were true now.
  const known = fresh ? payment : null;
  const [tab, setTab] = usePageTab(mayDecide ? TABS : TABS.slice(0, 2), "receipts");
  const [edited, mark] = useEditedTabs();
  const [notice, setNotice] = useState<Notice | null>(null);
  const signedOut = useCommandHold().phase === "signed_out";
  const said = useRef<HTMLDivElement>(null);
  // The form that was sent is gone, so the keyboard goes on from what became of it.
  useEffect(() => { if (notice) said.current?.focus(); }, [notice]);
  const confirmEdited = useCallback((on: boolean) => mark("confirm", on), [mark]);
  const reload = useCallback(() => { void load(); void readPayment(); }, [load, readPayment]);
  const receipts = data?.receipts ?? [];
  const accepted = receipts.filter((receipt) => receipt.reviewStatus === "accepted_for_confirmation").length;
  const open = receipts.filter((receipt) => receipt.reviewStatus === "uploaded" || receipt.reviewStatus === "under_review").length;
  return (
    <div className={styles.stack}>
      {notice ? <div ref={said} tabIndex={-1} className={styles.question}><StatusBanner tone={notice.tone}>{notice.text}</StatusBanner></div> : null}
      {failed ? (
        <>
          <StatusBanner tone="error">{failed}{data ? " آنچه می‌بینید شاید تازه نباشد." : ""}</StatusBanner>
          <div><Button variant="secondary" onClick={reload}>خواندن دوباره</Button></div>
        </>
      ) : null}
      {!data && !failed ? <p role="status">در حال بارگذاری…</p> : null}
      {data ? (
        <>
          {unread ? (
            <>
              <StatusBanner tone="error">{unread}{payment ? " شماره و مبلغ از خواندن پیشین است." : ""}</StatusBanner>
              {failed ? null : <div><Button variant="secondary" onClick={reload}>خواندن دوباره</Button></div>}
            </>
          ) : null}
          {signedOut ? null : (
            <Strip>
              {payment ? <PaymentTerms payment={payment} fresh={fresh} /> : null}
              <Term label="شناسهٔ صورتحساب" code wide>{data.invoiceId}</Term>
              <Term label="رسیدها">{count(receipts.length)}</Term>
              <Term label="بدون تصمیم">{count(open)}</Term>
              <Term label="پذیرفته برای تأیید">{count(accepted)}</Term>
            </Strip>
          )}
          {known && !signedOut ? <PaymentDifference payment={known} /> : null}
          {mayDecide ? null : <StatusBanner tone="info">{NOT_ALLOWED}</StatusBanner>}
          <Folder>
            <Tabs
              items={[
                { id: "receipts", label: "رسیدها", count: signedOut ? null : receipts.length, edited: Object.entries(edited).some(([name, on]) => on && name !== "confirm") },
                { id: "payment", label: "وضعیت پرداخت" },
                { id: "confirm", label: "تأیید پرداخت", edited: edited.confirm, disabledReason: mayDecide ? undefined : NOT_ALLOWED },
              ]}
              value={tab} onChange={setTab} label={TITLE} idBase="invoice-receipts"
            />
            <TabPanel idBase="invoice-receipts" id="receipts" active={tab === "receipts"}>
              {signedOut ? <SheetBody><p>{SIGNED_OUT_NOTE}</p></SheetBody> : null}
              {receipts.length === 0 && !signedOut ? <SheetBody><p>برای این صورتحساب رسیدی فرستاده نشده است.</p></SheetBody> : null}
              {receipts.length > 0 ? <Receipts receipts={receipts} reasonTexts={data.rejectionReasonTexts} mayDecide={mayDecide} onNotice={setNotice} onEdited={mark} reload={reload} /> : null}
            </TabPanel>
            <TabPanel idBase="invoice-receipts" id="payment" active={tab === "payment"}>
              {signedOut ? <SheetBody><p>{SIGNED_OUT_NOTE}</p></SheetBody> : known ? <PaymentRecord payment={known} />
                : <SheetBody><p>{unread || payment ? "وضعیت پرداخت این صورتحساب اکنون معلوم نیست." : "در حال بارگذاری…"}</p></SheetBody>}
            </TabPanel>
            <TabPanel idBase="invoice-receipts" id="confirm" active={tab === "confirm"}>
              {mayDecide ? (
                <Group title="تأیید پرداخت کامل صورتحساب">
                  <ConfirmPayment invoiceId={data.invoiceId} accepted={accepted} payment={known} readPayment={readPayment} onNotice={setNotice} onEdited={confirmEdited} reload={reload} />
                </Group>
              ) : null}
            </TabPanel>
          </Folder>
        </>
      ) : null}
    </div>
  );
}

/** The payment evidence of one invoice and what is decided about it (admin-menu.md §3.4.2). */
export default function InvoiceReceiptsPage() {
  const router = useRouter();
  const access = useAdminAccess();
  const id = typeof router.query.invoiceId === "string" ? router.query.invoiceId : null;
  const mayRead = access.permissions.includes("invoice:view");
  return (
    <>
      <Head>
        <title>{`${TITLE} · همسو ادمین`}</title>
      </Head>
      <AdminShell title={TITLE} support="بررسی رسید و تأیید پرداخت دو کار جدا هستند. فقط تأیید پرداخت، بدهی را تسویه می‌کند.">
        <p><Link href="/finance/receipts">بازگشت به فهرست رسیدها</Link></p>
        {access.phase === "ready" && !mayRead ? <StatusBanner tone="error">{READ_WORDS.forbidden}</StatusBanner> : null}
        {access.phase === "ready" && mayRead && id ? <Invoice key={id} id={id} mayDecide={access.permissions.includes("payment:confirm")} /> : null}
      </AdminShell>
    </>
  );
}
