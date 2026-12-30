import { useEffect, useRef, useState } from "react";
import { useKeepsTypedText } from "../../lib/admin-command";
import {
  RELEASE_CAUSES, RELEASE_CAUSE_EFFECTS, RELEASE_CAUSE_LABELS, causeBody, causeProblems, isFinalCause,
  type CauseForm, type CauseProblems, type ReleaseCause, type ReleasedAllocation,
} from "../../lib/release-cause";
import { marketFetch } from "../../lib/use-market-admin";
import styles from "../marketplace/marketplace.module.css";
import { Button } from "../ui/Button";
import { SelectInput, TextArea, TextInput } from "../ui/Field";
import { StatusBanner } from "../ui/StatusBanner";

const EMPTY: CauseForm = { cause: "", reason: "", evidenceReference: "" };

/** Records why an allocation was released. A cause that closes the fee record for good is asked twice. */
export function ReleaseCauseForm(props: {
  item: ReleasedAllocation;
  onRecorded: (cause: string) => void;
  /** Another decision was recorded meanwhile: the list must be read again. */
  onChanged: () => void;
}) {
  const [form, setForm] = useState<CauseForm>(EMPTY);
  const [problems, setProblems] = useState<CauseProblems>({});
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const question = useRef<HTMLHeadingElement>(null);
  useKeepsTypedText(form.reason !== "" || form.evidenceReference !== "");
  useEffect(() => {
    if (confirming) question.current?.focus();
  }, [confirming]);
  // The question was about the cause on the screen; a newer one asks it again.
  const seen = props.item.causeInForce?.causeId ?? null;
  useEffect(() => setConfirming(false), [seen]);

  const change = (field: keyof CauseForm, value: string) => {
    setForm((current) => ({ ...current, [field]: value }));
    setProblems((current) => ({ ...current, [field]: undefined }));
  };

  async function send() {
    setBusy(true);
    setError(null);
    const result = await marketFetch(`/api/finance/released-allocations/${props.item.allocationId}/cause`, { method: "POST", body: causeBody(form, props.item) });
    setBusy(false);
    if (result.ok) {
      setForm(EMPTY);
      props.onRecorded(form.cause);
      return;
    }
    setConfirming(false);
    setError(result.message);
    if (result.code === "RELEASE_CAUSE_CHANGED" || result.code === "RELEASE_CAUSE_FINAL") props.onChanged();
  }

  function next() {
    const found = causeProblems(form);
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    if (isFinalCause(form.cause)) setConfirming(true);
    else void send();
  }

  if (confirming) {
    return (
      <div className={styles.stack}>
        <h3 ref={question} tabIndex={-1} className={styles.formTitle}>ردیف کارمزد شرکت‌کننده برای همیشه بسته شود؟</h3>
        <StatusBanner tone="warning">
          علت: {RELEASE_CAUSE_LABELS[form.cause]}. {RELEASE_CAUSE_EFFECTS[form.cause as ReleaseCause]}
        </StatusBanner>
        <div className={styles.actions}>
          <Button variant="danger" disabled={busy} onClick={() => void send()}>ثبت قطعی علت</Button>
          <Button variant="secondary" disabled={busy} onClick={() => setConfirming(false)}>بازگشت به فرم</Button>
        </div>
      </div>
    );
  }
  return (
    <form
      className={styles.stack}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        next();
      }}
    >
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      <SelectInput
        label="علت آزادشدن"
        requirement="required"
        value={form.cause}
        error={problems.cause}
        hint={form.cause ? RELEASE_CAUSE_EFFECTS[form.cause as ReleaseCause] : undefined}
        onChange={(event) => change("cause", event.target.value)}
      >
        <option value="">انتخاب کنید</option>
        {RELEASE_CAUSES.map((cause) => <option key={cause} value={cause}>{RELEASE_CAUSE_LABELS[cause]}</option>)}
      </SelectInput>
      <TextArea label="دلیل این تشخیص" requirement="required" rows={3} maxLength={2000} value={form.reason} error={problems.reason} onChange={(event) => change("reason", event.target.value)} />
      <TextInput
        label="نشانی مدرک"
        requirement={form.cause === "undetermined" ? "optional" : "required"}
        hint="شماره یا نشانی سندی که این تشخیص بر آن تکیه دارد. اطلاعات هویتی ننویسید."
        maxLength={500}
        value={form.evidenceReference}
        error={problems.evidenceReference}
        onChange={(event) => change("evidenceReference", event.target.value)}
      />
      <div className={styles.actions}>
        <Button type="submit" disabled={busy}>{isFinalCause(form.cause) ? "ادامه" : "ثبت علت"}</Button>
      </div>
    </form>
  );
}
