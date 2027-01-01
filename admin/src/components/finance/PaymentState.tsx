import { formatAdminDateTime } from "../../lib/admin-date";
import { INVOICE_STATUS_LABELS } from "../../lib/market-admin-labels";
import { amountText, COMPARISON_WORDS, type PaymentState } from "../../lib/receipt-view";
import styles from "../legal/legal.module.css";
import { Entries } from "../ui/Record";
import { Group, Term } from "../ui/Sheet";
import { Status, type StatusTone } from "../ui/Status";
import { StatusBanner } from "../ui/StatusBanner";

const STATUS = new Map(Object.entries(INVOICE_STATUS_LABELS));
const TONES = new Map<string, StatusTone>([["issued", "wait"], ["debt_posted", "wait"], ["partially_paid", "plain"], ["settled", "good"], ["voided", "plain"]]);
const sent = (published: boolean | null): string => (published === null ? "معلوم نیست به سرویس مالی فرستاده شده باشد" : published ? "به سرویس مالی فرستاده شد" : "هنوز به سرویس مالی فرستاده نشده");

/** What the operator compares with the bank record: the facts of the invoice for the strip above the tabs. */
export function PaymentTerms({ payment }: { payment: PaymentState }) {
  const { invoice } = payment;
  const closed = invoice.status === "settled" || invoice.status === "voided";
  return (
    <>
      <Term label="شمارهٔ صورتحساب">{invoice.number ? <bdi dir="ltr">{invoice.number}</bdi> : "نوشته نشده"}</Term>
      <Term label="مبلغ">{amountText(invoice.amount, invoice.currency)}</Term>
      <Term label="وضعیت"><Status tone={TONES.get(invoice.status) ?? "unsure"}>{STATUS.get(invoice.status) ?? "نامشخص"}</Status></Term>
      <Term label="نوع">{invoice.syntheticTest ? "آزمایشی" : null}</Term>
      <Term label="مهلت پرداخت">{invoice.dueAt ? formatAdminDateTime(invoice.dueAt) : closed ? null : "مهلتی اعلام نشده"}</Term>
    </>
  );
}

/** The confirmations recorded for the invoice, and whether the invoice service says the same. */
export function PaymentRecord({ payment }: { payment: PaymentState }) {
  const difference = COMPARISON_WORDS[payment.state];
  return (
    <Group title="تأییدهای پرداخت">
      <div className={styles.fields}>
        {difference ? <StatusBanner tone="warning">{difference}</StatusBanner> : <p>وضعیت صورتحساب و تأییدهای ثبت‌شده با هم می‌خوانند.</p>}
        <Entries
          empty="هنوز پرداختی برای این صورتحساب تأیید نشده است."
          items={payment.confirmations.map((item) => ({
            key: String(item.position),
            name: <><strong>تأیید {item.position.toLocaleString("fa-IR")}</strong>: {amountText(item.amount, item.currency)}، واریز {formatAdminDateTime(item.paidAt)}، {sent(item.withdrawnAt ? item.withdrawalEventPublished : item.eventPublished)}</>,
            state: item.withdrawnAt ? <>پس گرفته شد، {formatAdminDateTime(item.withdrawnAt)}</> : <>برقرار، {formatAdminDateTime(item.confirmedAt)}</>,
          }))}
        />
      </div>
    </Group>
  );
}
