import { useEffect, useRef, useState } from "react";
import { useCommandHold, useKeepsTypedText } from "../../lib/admin-command";
import { formatAdminDateTime } from "../../lib/admin-date";
import { confirmationBody, confirmationProblems, EVIDENCE_LIMIT, NOTE_LIMIT, receiptError, tehranInstant, type Confirmation } from "../../lib/receipt-view";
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
  onNotice: (notice: { tone: "success" | "warning"; text: string } | null) => void;
  onEdited: (edited: boolean) => void;
  reload: () => void;
}) {
  const { onEdited, onNotice, reload } = props;
  const [form, setForm] = useState(START);
  const [problems, setProblems] = useState<ReturnType<typeof confirmationProblems>>({});
  const [asking, setAsking] = useState(false);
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
  const change = (next: Partial<Confirmation>) => { setForm({ ...form, ...next }); setProblems({}); };
  const instant = tehranInstant(form.day, form.time);

  function ask() {
    const found = confirmationProblems(form);
    setProblems(found);
    if (Object.keys(found).length === 0) setAsking(true);
  }
  async function confirm() {
    // One identifier until the confirmation is recorded: a repeat after a lost answer is recorded once.
    requestId.current ??= crypto.randomUUID();
    setTried(true);
    const done = await send("confirmation", confirmationBody(requestId.current, form), "تأیید پرداخت ثبت شد. وضعیت صورتحساب پس از رسیدن این تأیید به سرویس مالی تازه می‌شود.");
    setAsking(false);
    if (!done) return;
    setForm(START);
    setRecorded(true);
  }

  if (recorded) return <p>تأیید پرداخت این صورتحساب ثبت شد. در این صفحه کار دیگری لازم نیست.</p>;
  return (
    <div className={styles.fields}>
      <p>پیش از تأیید، واریز را در گردش حساب رسمی پیدا کنید و مبلغ آن را با مبلغ صورتحساب مقایسه کنید. این صفحه هنوز مبلغ و شمارهٔ صورتحساب را نشان نمی‌دهد. پرداخت بخشی از مبلغ تأیید نمی‌شود.</p>
      {props.accepted === 0 && phase !== "signed_out" ? <StatusBanner tone="info">هیچ رسیدی از این صورتحساب برای تأیید پذیرفته نشده است. تأیید پرداخت بدون رسید هم ممکن است، اگر مدرک بانکی دارید.</StatusBanner> : null}
      <FieldGrid>
        <DateField label="روز واریز در مدرک بانکی" requirement="required" value={form.day} error={problems.day} disabled={asking} onChange={(day) => change({ day })} />
        <TimeField label="ساعت واریز" requirement="required" value={form.time} error={problems.time} disabled={asking} onChange={(time) => change({ time })} />
      </FieldGrid>
      <TextInput label="نشانی مدرک بانکی" hint="بنویسید گردش حساب یا سند بانکی کجا نگهداری می‌شود. شمارهٔ کارت یا حساب کسی را ننویسید." requirement="required" autoComplete="off" maxLength={EVIDENCE_LIMIT}
        value={form.evidence} error={problems.evidence} disabled={asking} onChange={(event) => change({ evidence: event.target.value })} />
      <TextArea label="توضیح" requirement="optional" rows={2} maxLength={NOTE_LIMIT} value={form.note} disabled={asking} onChange={(event) => change({ note: event.target.value })} />
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      {tried && (phase === "unknown" || phase === "review") ? <p>اگر همین درخواست را با همین اطلاعات دوباره بفرستید، تأیید دومی ثبت نمی‌شود.</p> : null}
      {asking ? (
        <div role="group" aria-label="تأیید پرداخت">
          <p ref={question} tabIndex={-1} className={styles.question}>
            <strong>پرداخت کامل این صورتحساب تأیید شود؟</strong> زمان واریز {instant ? formatAdminDateTime(instant) : ""} است. با این تأیید، بدهی این صورتحساب تسویه می‌شود و از این صفحه نمی‌توان آن را پس گرفت.
          </p>
          <div className={records.confirm}>
            <Button variant="ghost" disabled={busy} onClick={() => setAsking(false)}>انصراف</Button>
            <Button variant="primary" disabled={busy} aria-busy={busy} onClick={() => void confirm()}>پرداخت تأیید شود</Button>
          </div>
        </div>
      ) : <div><Button variant="primary" onClick={ask}>تأیید پرداخت</Button></div>}
    </div>
  );
}
