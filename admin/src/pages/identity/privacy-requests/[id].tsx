import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import { useEffect, useRef, useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import styles from "../../../components/legal/legal.module.css";
import { Button } from "../../../components/ui/Button";
import { SelectInput, TextArea } from "../../../components/ui/Field";
import { Fact, Facts, Openable, RecordSection, Settings } from "../../../components/ui/Record";
import records from "../../../components/ui/Records.module.css";
import { Status } from "../../../components/ui/Status";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { sendAdminCommand, useKeepsTypedText } from "../../../lib/admin-command";
import { formatAdminDateTime } from "../../../lib/admin-date";
import {
  ANSWER_LIMIT, CHECK_LIMIT, PRIVACY_STATUS_LABELS, PRIVACY_STATUS_TONES, PRIVACY_TYPE_LABELS, parsePrivacyDetail, privacyError, privacyProblems,
  type PrivacyDetail, type PrivacyResult,
} from "../../../lib/privacy-request-view";
import { useAdminAccess } from "../../../lib/use-admin-access";
import { useAdminRead } from "../../../lib/use-admin-read";

const TITLE = "درخواست حریم خصوصی";
const WORDS = { forbidden: "این بخش فقط برای مدیر ارشد است.", missing: "این درخواست پیدا نشد." };
const NOTHING_HAPPENS = "ثبت پاسخ، اطلاعاتی را نمی‌فرستد، اصلاح یا حذف نمی‌کند و حسابی را نمی‌بندد.";
/** `onSend`: a new step begins, so what the page says about the one before it goes. */
type Step = { id: string; onSend: () => void; onDone: (text: string) => void; onStale: () => void };

/** Sends one step of this request. The page is read again when the answer shows that it is behind. */
function useStep({ id, onSend, onDone, onStale }: Step) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function send(name: "take" | PrivacyResult, body: Record<string, string>, done: string): Promise<void> {
    setBusy(true);
    setError(null);
    onSend();
    const reply = await sendAdminCommand(`/api/privacy-requests/${id}/${name}`, body);
    setBusy(false);
    if (reply.kind === "ok") return onDone(done);
    if (reply.kind !== "refused") return setError(reply.message || null);
    // The form of this step is gone after the next read, so the page itself says why.
    if (reply.code === "PRIVACY_REQUEST_CHANGED") return onStale();
    setError(reply.message ?? privacyError(reply.code, reply.status));
  }
  return { busy, error, send };
}

function Take(props: Step) {
  const { busy, error, send } = useStep(props);
  return (
    <RecordSection title="شروع بررسی" note="پس از شروع، کاربر وضعیت «در حال بررسی» را می‌بیند. سپس می‌توانید پاسخ بنویسید.">
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      <div><Button variant="primary" disabled={busy} aria-busy={busy} onClick={() => void send("take", {}, "بررسی شروع شد.")}>شروع بررسی</Button></div>
    </RecordSection>
  );
}

/** The answer that the person reads, and the note that only operators see. */
function Answer(props: Step) {
  const { busy, error, send } = useStep(props);
  const [result, setResult] = useState<PrivacyResult | "">("");
  const [answer, setAnswer] = useState("");
  const [check, setCheck] = useState("");
  const [problems, setProblems] = useState<ReturnType<typeof privacyProblems>>({});
  const [asking, setAsking] = useState(false);
  const question = useRef<HTMLParagraphElement>(null);
  useKeepsTypedText(answer !== "" || check !== "");
  useEffect(() => { if (asking) question.current?.focus(); }, [asking]);

  function ask() {
    const found = privacyProblems(result, answer, check);
    setProblems(found);
    if (Object.keys(found).length === 0) setAsking(true);
  }
  async function submit() {
    if (!result) return;
    await send(result, { answer: answer.trim(), ...(result === "answer" ? { authorityCheck: check.trim() } : {}) }, "پاسخ ثبت شد و کاربر آن را در حساب خود می‌بیند.");
    setAsking(false);
  }

  return (
    <RecordSection title="پاسخ به کاربر" note={NOTHING_HAPPENS}>
      <div className={styles.fields}>
        <SelectInput label="نتیجه" requirement="required" value={result} error={problems.result} disabled={asking}
          onChange={(event) => { setResult(event.target.value as PrivacyResult | ""); setProblems({}); }}>
          <option value="">انتخاب کنید</option>
          <option value="answer">پاسخ داده می‌شود</option>
          <option value="decline">پذیرفته نمی‌شود</option>
        </SelectInput>
        <TextArea label="متن پاسخ" hint="کاربر همین متن را می‌خواند. اطلاعات هویتی یا اطلاعات شخص دیگری را ننویسید." requirement="required" rows={4} maxLength={ANSWER_LIMIT}
          value={answer} error={problems.answer} disabled={asking} onChange={(event) => { setAnswer(event.target.value); setProblems({}); }} />
        {result === "answer" ? (
          <TextArea label="هویت درخواست‌کننده چگونه بررسی شد؟" hint="فقط مدیر ارشد این شرح را می‌بیند. شمارهٔ ملی، کد یا تصویر مدرک ننویسید." requirement="required" rows={2} maxLength={CHECK_LIMIT}
            value={check} error={problems.check} disabled={asking} onChange={(event) => { setCheck(event.target.value); setProblems({}); }} />
        ) : null}
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        {asking ? (
          <div role="group" aria-label="ثبت پاسخ">
            <p ref={question} tabIndex={-1} className={styles.question}>
              <strong>{result === "decline" ? "درخواست با همین پاسخ پذیرفته نشود؟" : "این پاسخ ثبت شود؟"}</strong> درخواست بسته می‌شود و متن پاسخ دیگر عوض نمی‌شود. {NOTHING_HAPPENS}
            </p>
            <div className={records.confirm}>
              <Button variant="ghost" disabled={busy} onClick={() => setAsking(false)}>انصراف</Button>
              <Button variant="primary" disabled={busy} aria-busy={busy} onClick={() => void submit()}>ثبت شود</Button>
            </div>
          </div>
        ) : <div><Button variant="primary" onClick={ask}>ثبت پاسخ</Button></div>}
      </div>
    </RecordSection>
  );
}

function History({ events }: { events: PrivacyDetail["events"] }) {
  if (events.length === 0) return null;
  return (
    <RecordSection title="سابقه">
      {events.map((event, index) => (
        <Openable key={`${event.at} ${event.status}`} open={event.answer !== null && index === events.length - 1 ? true : undefined}
          name={PRIVACY_STATUS_LABELS[event.status]} sub={formatAdminDateTime(event.at)}>
          <Facts>
            <Fact label="اپراتور" code="long">{event.operatorId}</Fact>
            {event.answer !== null ? <Fact label="پاسخ به کاربر"><bdi className={styles.written}>{event.answer}</bdi></Fact> : null}
            {event.authorityCheck !== null ? <Fact label="شرح بررسی هویت"><bdi className={styles.written}>{event.authorityCheck}</bdi></Fact> : null}
          </Facts>
        </Openable>
      ))}
    </RecordSection>
  );
}

function Request({ id }: { id: string }) {
  const { data, failed, load } = useAdminRead(`/api/privacy-requests/${encodeURIComponent(id)}`, parsePrivacyDetail, WORDS);
  const [notice, setNotice] = useState<{ tone: "success" | "warning"; text: string } | null>(null);
  const step: Step = {
    id,
    onSend: () => setNotice(null),
    onDone: (text) => { setNotice({ tone: "success", text }); void load(); },
    onStale: () => { setNotice({ tone: "warning", text: privacyError("PRIVACY_REQUEST_CHANGED", 409) }); void load(); },
  };
  return (
    <Settings>
      {notice ? <StatusBanner tone={notice.tone}>{notice.text}</StatusBanner> : null}
      {failed ? (
        <>
          <StatusBanner tone="error">{failed}{data ? " آنچه می‌بینید شاید تازه نباشد." : ""}</StatusBanner>
          <div><Button variant="secondary" onClick={() => void load()}>خواندن دوباره</Button></div>
        </>
      ) : null}
      {!data && !failed ? <p role="status">در حال بارگذاری…</p> : null}
      {data ? (
        <>
          <Facts summary>
            <Fact label="نوع">{PRIVACY_TYPE_LABELS[data.type]}</Fact>
            <Fact label="وضعیت"><Status tone={PRIVACY_STATUS_TONES[data.status]}><span data-privacy-status={data.status}>{PRIVACY_STATUS_LABELS[data.status]}</span></Status></Fact>
            <Fact label="شمارهٔ پیگیری" code="short">{data.reference}</Fact>
            <Fact label="زمان ثبت">{formatAdminDateTime(data.createdAt)}</Fact>
          </Facts>
          <RecordSection title="نوشتهٔ کاربر">
            <p>{data.description ? <bdi className={styles.written}>{data.description}</bdi> : "توضیحی نوشته نشده است."}</p>
            <div><Link href={`/identity/parties/users/${data.userAccountId}`}>حساب این کاربر</Link></div>
          </RecordSection>
          {data.status === "received" ? <Take {...step} /> : null}
          {data.status === "in_review" ? <Answer {...step} /> : null}
          <History events={data.events} />
        </>
      ) : null}
    </Settings>
  );
}

/** One request about a person's own data (D-350): taking it into review and answering it. */
export default function PrivacyRequestPage() {
  const router = useRouter();
  const access = useAdminAccess();
  const id = typeof router.query.id === "string" ? router.query.id : null;
  return (
    <>
      <Head>
        <title>{`${TITLE} · همسو ادمین`}</title>
      </Head>
      <AdminShell title={TITLE}>
        {access.phase === "ready" && !access.isSingletonSuperAdmin ? <StatusBanner tone="error">{WORDS.forbidden}</StatusBanner> : null}
        {access.phase === "ready" && access.isSingletonSuperAdmin && id ? <Request key={id} id={id} /> : null}
      </AdminShell>
    </>
  );
}
