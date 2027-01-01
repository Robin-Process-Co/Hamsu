import { useEffect, useRef, useState } from "react";
import { REASON_LIMIT } from "../../lib/legal-document-view";
import { Button } from "../ui/Button";
import { TextArea } from "../ui/Field";
import { Openable } from "../ui/Record";
import records from "../ui/Records.module.css";
import { StatusBanner } from "../ui/StatusBanner";
import styles from "./legal.module.css";
import { useLegalCommand } from "./use-legal";

/** Ends registration on Test/Stage at once (D-362): a reason, then a question that says what follows. */
export function EndTestTexts(props: { onSend: () => void; onDone: (text: string) => void; onStale: () => void }) {
  const { busy, error, send } = useLegalCommand(props);
  const [reason, setReason] = useState("");
  const [checked, setChecked] = useState(false);
  const [asking, setAsking] = useState(false);
  const question = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (asking) question.current?.focus(); }, [asking]);

  async function end() {
    const answer = await send("end-test-texts", { reason: reason.trim() });
    setAsking(false);
    if (answer) props.onDone("ثبت‌نام آزمایشی بسته شد و دیگر کدی برای ثبت‌نام فرستاده نمی‌شود.");
  }
  return (
    <Openable name="بستن ثبت‌نام آزمایشی">
      <div className={styles.fields}>
        <TextArea label="دلیل" requirement="required" rows={2} maxLength={Math.min(REASON_LIMIT, 500)} value={reason} disabled={asking}
          error={checked && !reason.trim() ? "این مورد لازم است." : null} onChange={(event) => setReason(event.target.value)} />
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        {asking ? (
          <div role="group" aria-label="بستن ثبت‌نام آزمایشی">
            <p ref={question} tabIndex={-1} className={styles.question}>
              <strong>ثبت‌نام آزمایشی همین حالا بسته شود؟</strong> ثبت‌نام‌های نیمه‌کاره هم ادامه پیدا نمی‌کنند. حساب‌های ساخته‌شده می‌مانند. ثبت‌نام فقط وقتی باز می‌شود که مدیر ارشد نسخهٔ تازهٔ هر دو متن آزمایشی را منتشر کند.
            </p>
            <div className={records.confirm}>
              <Button variant="ghost" disabled={busy} onClick={() => setAsking(false)}>انصراف</Button>
              <Button variant="danger" disabled={busy} aria-busy={busy} onClick={() => void end()}>بسته شود</Button>
            </div>
          </div>
        ) : <div><Button variant="secondary" onClick={() => { setChecked(true); if (reason.trim()) setAsking(true); }}>بستن ثبت‌نام</Button></div>}
      </div>
    </Openable>
  );
}
