import { useEffect, useRef, useState } from "react";
import { formatAdminDate } from "../../lib/admin-date";
import {
  DRAFT_LABELS, REASON_LIMIT, REFERENCE_LIMIT, faNumber, isConsentKind, isTestKind, missingParts, type LegalDraft, type LegalList,
} from "../../lib/legal-document-view";
import { Button } from "../ui/Button";
import { FieldGrid, TextArea, TextInput } from "../ui/Field";
import { Fact, Facts, Openable, RecordSection } from "../ui/Record";
import records from "../ui/Records.module.css";
import { StatusBanner } from "../ui/StatusBanner";
import styles from "./legal.module.css";
import { useLegalCommand } from "./use-legal";

const NEEDED = "این مورد لازم است.";

/** Publishing: two references, then a second question that says what follows. */
function Publish(props: { draft: LegalDraft; onTyped: (typed: boolean) => void; onDone: (text: string) => void; onSend: () => void; onStale: () => void }) {
  const { draft, onTyped } = props;
  const { busy, error, send } = useLegalCommand(props);
  const [approval, setApproval] = useState("");
  const [review, setReview] = useState("");
  const [checked, setChecked] = useState(false);
  const [asking, setAsking] = useState(false);
  const question = useRef<HTMLParagraphElement>(null);
  useEffect(() => { onTyped(approval !== "" || review !== ""); }, [approval, review, onTyped]);
  useEffect(() => () => onTyped(false), [onTyped]);
  useEffect(() => { if (asking) question.current?.focus(); }, [asking]);
  // The question was about the revision on the screen.
  useEffect(() => setAsking(false), [draft.draftId, draft.revision]);
  const day = formatAdminDate(draft.shown.validFrom);

  async function publish() {
    const answer = await send("publish", { draftId: draft.draftId, revision: draft.revision, approvalReference: approval.trim(), legalReviewReference: review.trim() });
    setAsking(false);
    if (answer) props.onDone(`${typeof answer.version === "string" ? `نسخهٔ ${faNumber(answer.version)}` : "متن"} منتشر شد و از ${day} شروع می‌شود.`);
  }

  return (
    <RecordSection title="انتشار" note="متن منتشرشده دیگر عوض نمی‌شود. هر تغییر بعدی نسخهٔ تازه‌ای می‌خواهد.">
      <FieldGrid>
        <TextInput label="شماره یا نشانی تأیید مالک" hint="جایی که تأیید مالک برای همین متن ثبت شده است." requirement="required" maxLength={REFERENCE_LIMIT} value={approval}
          disabled={asking} error={checked && !approval.trim() ? NEEDED : null} onChange={(event) => setApproval(event.target.value)} />
        <TextInput label="شماره یا نشانی بررسی حقوقی" hint={isTestKind(draft.kind) ? "متن آزمایشی بررسی حقوقی ندارد؛ همین را بنویسید." : "جایی که نتیجهٔ بررسی حقوقی همین متن ثبت شده است."} requirement="required" maxLength={REFERENCE_LIMIT} value={review}
          disabled={asking} error={checked && !review.trim() ? NEEDED : null} onChange={(event) => setReview(event.target.value)} />
      </FieldGrid>
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      {asking ? (
        <div role="group" aria-label="تأیید انتشار">
          <p ref={question} tabIndex={-1} className={styles.question}>
            <strong>{isTestKind(draft.kind) ? "این متن آزمایشی منتشر شود؟" : "این متن منتشر شود؟"}</strong> از {day} {isTestKind(draft.kind) ? "فقط هنگام ثبت‌نام با نشانی آزمایشی" : "برای کاربران"} نمایش داده می‌شود و پس از انتشار قابل تغییر یا بازگشت نیست.{" "}
            {isConsentKind(draft.kind) ? "از همان روز، پیش از این مرحله از کاربر پرسیده می‌شود."
              : draft.shown.requiresAcceptance ? isTestKind(draft.kind) ? "حساب‌هایی که با متن آزمایشی ثبت‌نام کرده‌اند باید این نسخه را بپذیرند." : "همهٔ کاربران باید این نسخه را بپذیرند." : "پذیرش‌های قبلی معتبر می‌ماند و دوباره پرسیده نمی‌شود."}
          </p>
          <div className={records.confirm}>
            <Button variant="ghost" disabled={busy} onClick={() => setAsking(false)}>انصراف</Button>
            <Button variant="primary" disabled={busy} aria-busy={busy} onClick={() => void publish()}>منتشر شود</Button>
          </div>
        </div>
      ) : (
        <div><Button variant="primary" onClick={() => { setChecked(true); if (approval.trim() && review.trim()) setAsking(true); }}>انتشار متن</Button></div>
      )}
    </RecordSection>
  );
}

function Return(props: { draft: LegalDraft; onTyped: (typed: boolean) => void; onDone: (text: string) => void; onSend: () => void; onStale: () => void }) {
  const { draft, onTyped } = props;
  const { busy, error, send } = useLegalCommand(props);
  const [reason, setReason] = useState("");
  const [checked, setChecked] = useState(false);
  useEffect(() => { onTyped(reason !== ""); }, [reason, onTyped]);
  useEffect(() => () => onTyped(false), [onTyped]);
  return (
    <Openable name="بازگرداندن برای اصلاح">
      <div className={styles.fields}>
        <TextArea label="چه چیزی باید اصلاح شود؟" hint="نویسنده این دلیل را در سابقه می‌بیند." requirement="required" rows={3} maxLength={REASON_LIMIT} value={reason}
          error={checked && !reason.trim() ? NEEDED : null} onChange={(event) => setReason(event.target.value)} />
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        <div>
          <Button variant="secondary" disabled={busy} aria-busy={busy} onClick={async () => {
            setChecked(true);
            if (reason.trim() && (await send("return", { draftId: draft.draftId, revision: draft.revision, reason: reason.trim() }))) props.onDone("پیش‌نویس برای اصلاح برگشت.");
          }}>بازگرداندن</Button>
        </div>
      </div>
    </Openable>
  );
}

function Submit(props: { draft: LegalDraft; ready: boolean; onDone: (text: string) => void; onSend: () => void; onStale: () => void }) {
  const { busy, error, send } = useLegalCommand(props);
  return (
    <>
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      <div>
        <Button variant="primary" disabled={busy || !props.ready} aria-busy={busy} onClick={async () => {
          if (await send("submit", { draftId: props.draft.draftId, revision: props.draft.revision })) props.onDone("پیش‌نویس برای تصمیم ارسال شد.");
        }}>ارسال برای تصمیم</Button>
      </div>
    </>
  );
}

/** What can be done with the saved draft now: submit it, return it or publish it. The service decides each again. */
export function DraftDecision(props: {
  draft: LegalDraft; rights: LegalList; edited: boolean; onTyped: (part: "publish" | "return", typed: boolean) => void; onDone: (text: string) => void; onSend: () => void; onStale: () => void;
}) {
  const { draft, rights, onTyped } = props;
  const { shown } = draft;
  const missing = missingParts(shown.content);
  const ready = missing.length === 0 && shown.validFrom !== null;
  const returned = draft.status === "returned" ? draft.events.find((event) => event.action === "returned") : undefined;
  const publishTyped = useRef((typed: boolean) => onTyped("publish", typed)).current;
  const returnTyped = useRef((typed: boolean) => onTyped("return", typed)).current;
  return (
    <div className={styles.stack}>
      <Facts>
        <Fact label="وضعیت">{DRAFT_LABELS[draft.status]}</Fact>
        <Fact label="ویرایش">{faNumber(draft.revision)}</Fact>
        <Fact label="روز شروع">{shown.validFrom ? formatAdminDate(shown.validFrom) : "تعیین نشده"}</Fact>
        <Fact label="پذیرش">{shown.requiresAcceptance ? "از همه پرسیده می‌شود" : "پذیرش‌های قبلی معتبر می‌ماند"}</Fact>
      </Facts>
      {props.edited ? <StatusBanner tone="warning">در زبانهٔ «متن» تغییر ذخیره‌نشده دارید. آنچه اینجا ارسال یا منتشر می‌شود متن ذخیره‌شده است، نه نوشتهٔ تازهٔ شما.</StatusBanner> : null}
      {returned ? <StatusBanner tone="warning">برای اصلاح برگشته است: <bdi>{returned.reason}</bdi></StatusBanner> : null}
      {draft.status !== "submitted" && !ready ? (
        <div>
          <p>پیش از ارسال این‌ها باید کامل شود:</p>
          <ul className={styles.list}>
            {shown.validFrom === null ? <li>روز شروع</li> : null}
            {missing.map((part) => <li key={part}>{part}</li>)}
          </ul>
        </div>
      ) : null}
      {draft.status === "returned" ? <p>پس از اصلاح و ذخیرهٔ متن می‌توانید دوباره آن را ارسال کنید.</p> : null}
      {draft.status === "draft" && !rights.mayWrite ? <p>نویسنده هنوز این پیش‌نویس را ارسال نکرده است.</p> : null}
      {draft.status === "draft" && rights.mayWrite ? <Submit draft={draft} ready={ready && !props.edited} onDone={props.onDone} onSend={props.onSend} onStale={props.onStale} /> : null}
      {draft.status === "submitted" && !rights.mayPublish ? <p>این پیش‌نویس منتظر تصمیم کسی است که مجوز انتشار دارد.</p> : null}
      {draft.status === "submitted" && rights.mayPublish ? (
        <>
          {draft.isAuthor && !rights.approvesAlone
            ? <StatusBanner tone="info">شما این پیش‌نویس را نوشته یا فرستاده‌اید. شخص دیگری باید آن را منتشر کند.</StatusBanner>
            : <Publish draft={draft} onTyped={publishTyped} onDone={props.onDone} onSend={props.onSend} onStale={props.onStale} />}
          <Return draft={draft} onTyped={returnTyped} onDone={props.onDone} onSend={props.onSend} onStale={props.onStale} />
        </>
      ) : null}
    </div>
  );
}
