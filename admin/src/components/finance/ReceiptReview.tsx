import { useEffect, useRef, useState } from "react";
import { readUnauthenticated, useCommandHold, useKeepsTypedText } from "../../lib/admin-command";
import { formatAdminDateTime } from "../../lib/admin-date";
import {
  decisionBody, decisionProblems, fileKind, fileName, fileSize, NOTE_LIMIT, reasonText, receiptError, REJECTION_REASONS, REVIEW_LABELS, REVIEW_TONES, shortId, STALE_CODES,
  type Decision, type InvoiceReceipt, type ReasonTexts,
} from "../../lib/receipt-view";
import { useRequestStep } from "../../lib/use-request-step";
import styles from "../legal/legal.module.css";
import { Button } from "../ui/Button";
import { SelectInput, TextArea } from "../ui/Field";
import { Entries } from "../ui/Record";
import records from "../ui/Records.module.css";
import { Group, Term, Terms } from "../ui/Sheet";
import { Status } from "../ui/Status";
import { StatusBanner } from "../ui/StatusBanner";

/** Fetches the file first, so that a refusal is said on this page instead of in a page of its own. */
function Download({ receipt }: { receipt: InvoiceReceipt }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function download() {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/finance/receipts/${receipt.receiptId}/content`, { cache: "no-store" }).catch(() => null);
    const file = res?.ok ? await res.blob().catch(() => null) : null;
    setBusy(false);
    if (res?.status === 401) return readUnauthenticated();
    if (!file) {
      const body = (await res?.json().catch(() => null)) as { code?: unknown } | null | undefined;
      return setError(res && !res.ok ? receiptError(typeof body?.code === "string" ? body.code : null, res.status) : "فایل دریافت نشد. دوباره تلاش کنید.");
    }
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = fileName(receipt);
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  }
  return (
    <div className={styles.fields}>
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      <div><Button variant="secondary" disabled={busy} aria-busy={busy} onClick={() => void download()}>{busy ? "در حال دریافت…" : "دریافت فایل رسید"}</Button></div>
    </div>
  );
}

const START: Decision = { to: "", reasonCode: "", note: "" };

type Props = {
  receipt: InvoiceReceipt; mayDecide: boolean;
  reasonTexts: ReasonTexts | undefined;
  onNotice: (notice: { tone: "success" | "warning"; text: string } | null) => void;
  onEdited: (name: string, edited: boolean) => void;
  reload: () => void;
};

/** Takes the receipt into review, then decides about it. A decision is final, so its question comes first. */
function Steps({ receipt, reasonTexts, onNotice, onEdited, reload }: Props) {
  const [form, setForm] = useState(START);
  const [problems, setProblems] = useState<ReturnType<typeof decisionProblems>>({});
  const [asking, setAsking] = useState(false);
  const question = useRef<HTMLParagraphElement>(null);
  const { busy, error, send } = useRequestStep({
    url: `/api/finance/receipts/${receipt.receiptId}`, staleCode: STALE_CODES, errorOf: receiptError,
    onSend: () => onNotice(null),
    onDone: (text) => { onNotice({ tone: "success", text }); reload(); },
    onStale: (code) => { onNotice({ tone: "warning", text: receiptError(code, 409) }); reload(); },
  });
  const typed = form.to !== "" || form.note !== "";
  const name = `receipt-${receipt.receiptId}`;
  useKeepsTypedText(typed);
  useEffect(() => onEdited(name, typed), [onEdited, name, typed]);
  useEffect(() => () => onEdited(name, false), [onEdited, name]);
  useEffect(() => { if (asking) question.current?.focus(); }, [asking]);
  const change = (next: Partial<Decision>) => { setForm({ ...form, ...next }); setProblems({}); };
  const rejects = form.to === "rejected";

  if (receipt.reviewStatus === "uploaded") {
    return (
      <div className={styles.fields}>
        <p>با شروع بررسی، پرداخت‌کننده می‌بیند که رسیدش در حال بررسی است.</p>
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        <div><Button variant="primary" disabled={busy} aria-busy={busy} onClick={() => void send("decision", { to: "under_review", expectedStatus: "uploaded" }, "بررسی رسید شروع شد.")}>شروع بررسی</Button></div>
      </div>
    );
  }
  function ask() {
    const found = decisionProblems(form);
    setProblems(found);
    if (Object.keys(found).length === 0) setAsking(true);
  }
  async function decide() {
    const done = await send("decision", decisionBody(form), rejects ? "رسید رد شد." : "رسید برای تأیید پرداخت پذیرفته شد. خود پرداخت هنوز تأیید نشده است.");
    setAsking(false);
    if (done) setForm(START);
  }
  return (
    <div className={styles.fields}>
      <SelectInput label="نتیجهٔ بررسی" requirement="required" value={form.to} error={problems.to} disabled={asking} onChange={(event) => change({ to: event.target.value as Decision["to"] })}>
        <option value="">انتخاب کنید</option>
        <option value="accepted_for_confirmation">پذیرفته برای تأیید پرداخت</option>
        <option value="rejected">رد رسید</option>
      </SelectInput>
      {rejects ? (
        <SelectInput label="دلیلی که پرداخت‌کننده می‌بیند" requirement="required" value={form.reasonCode} error={problems.reasonCode} disabled={asking}
          onChange={(event) => change({ reasonCode: event.target.value as Decision["reasonCode"] })}>
          <option value="">انتخاب کنید</option>
          {REJECTION_REASONS.map((reason) => <option key={reason} value={reason}>{reasonText(reason, reasonTexts)}</option>)}
        </SelectInput>
      ) : null}
      <TextArea label="یادداشت داخلی" hint="پرداخت‌کننده این یادداشت را نمی‌بیند." requirement={rejects ? "required" : "optional"} rows={2} maxLength={NOTE_LIMIT}
        value={form.note} error={problems.note} disabled={asking} onChange={(event) => change({ note: event.target.value })} />
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      {asking ? (
        <div role="group" aria-label="ثبت نتیجهٔ بررسی">
          <p ref={question} tabIndex={-1} className={styles.question}>
            <strong>{rejects ? "این رسید رد شود؟" : "این رسید برای تأیید پرداخت پذیرفته شود؟"}</strong>{" "}
            {rejects && form.reasonCode ? `پرداخت‌کننده این متن را می‌بیند: «${reasonText(form.reasonCode, reasonTexts)}»` : "این کار پرداخت را تأیید نمی‌کند."} نتیجه دیگر عوض نمی‌شود.
          </p>
          <div className={records.confirm}>
            <Button variant="ghost" disabled={busy} onClick={() => setAsking(false)}>انصراف</Button>
            <Button variant={rejects ? "danger" : "primary"} disabled={busy} aria-busy={busy} onClick={() => void decide()}>{rejects ? "رسید رد شود" : "رسید پذیرفته شود"}</Button>
          </div>
        </div>
      ) : <div><Button variant="primary" onClick={ask}>ثبت نتیجه</Button></div>}
    </div>
  );
}

/** One receipt: what the payer sent, what was done about it, and the next step. */
export function ReceiptReview(props: Props) {
  const { receipt, mayDecide } = props;
  const signedOut = useCommandHold().phase === "signed_out";
  const open = receipt.reviewStatus === "uploaded" || receipt.reviewStatus === "under_review";
  return (
    <>
      {signedOut ? null : (
        <Group title="آنچه پرداخت‌کننده فرستاده است">
          <div className={styles.fields}>
            {receipt.sameReferenceCount > 0 ? (
              <StatusBanner tone="warning">همین شمارهٔ تراکنش در {receipt.sameReferenceCount.toLocaleString("fa-IR")} رسید دیگر هم آمده است. پیش از تصمیم بررسی کنید که یک واریز دو بار استفاده نشده باشد.</StatusBanner>
            ) : null}
            <Terms>
              <Term label="وضعیت"><Status tone={REVIEW_TONES[receipt.reviewStatus]}>{REVIEW_LABELS[receipt.reviewStatus]}</Status></Term>
              <Term label="زمان ارسال">{formatAdminDateTime(receipt.uploadedAt)}</Term>
              <Term label="شمارهٔ تراکنش">{receipt.transactionReference ? <bdi dir="ltr">{receipt.transactionReference}</bdi> : "نوشته نشده"}</Term>
              <Term label="فایل">{receipt.contentType ? <>{fileKind(receipt.contentType)}{receipt.sizeBytes === null ? null : <>، {fileSize(receipt.sizeBytes)}</>}</> : "فایلی ثبت نشده"}</Term>
              <Term label="دلیل اعلام‌شده به پرداخت‌کننده" wide>{receipt.rejectionReason ? reasonText(receipt.rejectionReason, props.reasonTexts) : null}</Term>
              <Term label="طرف فرستنده" code wide>{receipt.uploaderPartyId}</Term>
              <Term label="شناسهٔ رسید" code wide>{receipt.receiptId}</Term>
            </Terms>
            {receipt.contentType ? <Download receipt={receipt} /> : null}
          </div>
        </Group>
      )}
      {mayDecide && open ? <Group title={receipt.reviewStatus === "uploaded" ? "بررسی" : "نتیجهٔ بررسی"}><Steps {...props} /></Group> : null}
      {signedOut ? null : (
        <Group title="سابقهٔ بررسی">
          <Entries
            empty="هنوز کسی این رسید را بررسی نکرده است."
            items={receipt.reviews.map((step, index) => ({
              key: String(index),
              name: <><strong>{REVIEW_LABELS[step.to]}</strong>{step.note ? <>: <bdi className={styles.written}>{step.note}</bdi></> : null}</>,
              state: <>{formatAdminDateTime(step.reviewedAt)}، <bdi dir="ltr" title={step.actorId}>{shortId(step.actorId)}</bdi></>,
            }))}
          />
        </Group>
      )}
    </>
  );
}
