import { useEffect, useRef, useState } from "react";
import { useCommandHold, useKeepsTypedText } from "../../lib/admin-command";
import { formatAdminDateTime } from "../../lib/admin-date";
import { amountText, confirmationBody, confirmationProblems, EVIDENCE_LIMIT, NOTE_LIMIT, receiptError, tehranInstant, type Confirmation, type PaymentState } from "../../lib/receipt-view";
import { useRequestStep } from "../../lib/use-request-step";
import styles from "../legal/legal.module.css";
import { Button } from "../ui/Button";
import { DateField, TimeField } from "../ui/DateField";
import { FieldGrid, TextArea, TextInput } from "../ui/Field";
import records from "../ui/Records.module.css";
import { StatusBanner } from "../ui/StatusBanner";

const START: Confirmation = { day: "", time: "", evidence: "", note: "" };

/**
 * Confirms that the invoice was paid in full, from the bank evidence and not from a receipt (D-005).
 * Nothing is filled in beforehand: the operator states what the bank record says.
 */
export function ConfirmPayment(props: {
  invoiceId: string;
  /** How many receipts of the invoice were accepted for confirmation. */
  accepted: number;
  /** The invoice as the last read gave it; null before the first answer and since a read failed. */
  payment: PaymentState | null;
  /** Reads the invoice again; true when an answer came. */
  readPayment: () => Promise<boolean>;
  onNotice: (notice: { tone: "success" | "warning"; text: string } | null) => void;
  onEdited: (edited: boolean) => void;
  reload: () => void;
}) {
  const { onEdited, onNotice, payment, reload } = props;
  const [form, setForm] = useState(START);
  const [problems, setProblems] = useState<ReturnType<typeof confirmationProblems>>({});
  const [asking, setAsking] = useState(false);
  /** What the question said when it was answered: it stays until the command has its answer, whatever is read meanwhile. */
  const [sent, setSent] = useState<typeof payment>(null);
  const [reading, setReading] = useState(false);
  const [unread, setUnread] = useState(false);
  const [tried, setTried] = useState(false);
  const [recorded, setRecorded] = useState(false);
  const question = useRef<HTMLParagraphElement>(null);
  const requestId = useRef<string | null>(null);
  const { phase } = useCommandHold();
  const { busy, error, send } = useRequestStep({
    url: `/api/finance/invoices/${props.invoiceId}`, staleCode: [], errorOf: receiptError, onStale: () => undefined,
    onSend: () => onNotice(null),
    onDone: (text) => { onNotice({ tone: "success", text }); reload(); },
  });
  const typed = Object.values(form).some((value) => value !== "");
  useKeepsTypedText(typed);
  useEffect(() => onEdited(typed), [onEdited, typed]);
  useEffect(() => { if (asking) question.current?.focus(); }, [asking]);
  const change = (next: Partial<Confirmation>) => { setForm({ ...form, ...next }); setProblems({}); setUnread(false); };
  const confirmed = payment?.confirmationInForce === true;
  const closed = payment?.invoice.status === "settled" || payment?.invoice.status === "voided";
  // The service refuses both. A settled invoice without a confirmation is a difference to examine, not one to confirm here.
  const needless = confirmed ? "پرداخت این صورتحساب پیش‌تر تأیید شده است. تأیید دیگری لازم نیست."
    : closed ? "این صورتحساب تسویه یا ابطال شده است و پرداخت آن را نمی‌توان در این صفحه تأیید کرد." : null;
  const ground = sent ?? payment;
  const open = asking && ground !== null && (sent !== null || needless === null);
  // Once closed by a later reading, the question comes back only when it is asked for again.
  if (asking && !open) setAsking(false);
  const instant = tehranInstant(form.day, form.time);

  /** The amount and status are read again at this moment, and without them nothing is asked. */
  async function ask() {
    if (reading) return;
    const found = confirmationProblems(form);
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    setReading(true);
    setUnread(false);
    const read = await props.readPayment();
    setReading(false);
    setUnread(!read);
    setAsking(read);
  }
  async function confirm() {
    // One identifier until the confirmation is recorded: a repeat after a lost answer is recorded once.
    requestId.current ??= crypto.randomUUID();
    setTried(true);
    setSent(payment);
    const done = await send("confirmation", confirmationBody(requestId.current, form), "تأیید پرداخت ثبت شد. وضعیت صورتحساب پس از رسیدن این تأیید به سرویس مالی تازه می‌شود.");
    setSent(null);
    setAsking(false);
    if (!done) return;
    setForm(START);
    setRecorded(true);
  }

  if (recorded) return <p>تأیید پرداخت این صورتحساب ثبت شد. در این صفحه کار دیگری لازم نیست.</p>;
  if (needless && !typed && phase !== "signed_out") return <p>{needless}</p>;
  return (
    <div className={styles.fields}>
      <p>پیش از تأیید، واریز را در گردش حساب رسمی پیدا کنید و مبلغ آن را با مبلغ صورتحساب در بالای همین صفحه مقایسه کنید. پرداخت بخشی از مبلغ تأیید نمی‌شود.</p>
      {props.accepted === 0 && phase !== "signed_out" ? <StatusBanner tone="info">هیچ رسیدی از این صورتحساب برای تأیید پذیرفته نشده است. تأیید پرداخت بدون رسید هم ممکن است، اگر مدرک بانکی دارید.</StatusBanner> : null}
      <FieldGrid>
        <DateField label="روز واریز در مدرک بانکی" requirement="required" value={form.day} error={problems.day} disabled={open || reading} onChange={(day) => change({ day })} />
        <TimeField label="ساعت واریز" requirement="required" value={form.time} error={problems.time} disabled={open || reading} onChange={(time) => change({ time })} />
      </FieldGrid>
      <TextInput label="نشانی مدرک بانکی" hint="بنویسید گردش حساب یا سند بانکی کجا نگهداری می‌شود. شمارهٔ کارت یا حساب کسی را ننویسید." requirement="required" autoComplete="off" maxLength={EVIDENCE_LIMIT}
        value={form.evidence} error={problems.evidence} disabled={open || reading} onChange={(event) => change({ evidence: event.target.value })} />
      <TextArea label="توضیح" requirement="optional" rows={2} maxLength={NOTE_LIMIT} value={form.note} disabled={open || reading} onChange={(event) => change({ note: event.target.value })} />
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      {tried && (phase === "unknown" || phase === "review") ? <p>اگر همین درخواست را با همین اطلاعات دوباره بفرستید، تأیید دومی ثبت نمی‌شود.</p> : null}
      {unread ? <StatusBanner tone="error">مبلغ و وضعیت تازهٔ صورتحساب خوانده نشد و چیزی فرستاده نشد. کمی بعد دوباره تلاش کنید.</StatusBanner> : null}
      {needless && phase !== "signed_out" ? <StatusBanner tone="info">{needless}</StatusBanner> : null}
      {open ? (
        <div role="group" aria-label="تأیید پرداخت">
          <p ref={question} tabIndex={-1} className={styles.question}>
            <strong>پرداخت کامل این صورتحساب تأیید شود؟</strong> {ground.invoice.syntheticTest ? "این صورتحساب آزمایشی است. " : ""}مبلغ آن {amountText(ground.invoice.amount, ground.invoice.currency)} و زمان واریز {instant ? formatAdminDateTime(instant) : ""} است. با این تأیید، بدهی این صورتحساب تسویه می‌شود و از این صفحه نمی‌توان آن را پس گرفت.
          </p>
          <div className={records.confirm}>
            <Button variant="ghost" disabled={busy} onClick={() => setAsking(false)}>انصراف</Button>
            <Button variant="primary" disabled={busy} aria-busy={busy} onClick={() => void confirm()}>پرداخت تأیید شود</Button>
          </div>
        </div>
      ) : needless ? null : <div><Button variant="primary" aria-busy={reading} onClick={() => void ask()}>تأیید پرداخت</Button></div>}
    </div>
  );
}
