import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import legal from "../../../components/legal/legal.module.css";
import { MarketGate, canRun } from "../../../components/marketplace/MarketGate";
import { MarketSectionLinks } from "../../../components/marketplace/MarketSectionLinks";
import { Button } from "../../../components/ui/Button";
import { SelectInput, TextArea } from "../../../components/ui/Field";
import { Fact, Facts, Openable, Settings } from "../../../components/ui/Record";
import records from "../../../components/ui/Records.module.css";
import { Status } from "../../../components/ui/Status";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { TabPanel, Tabs } from "../../../components/ui/Tabs";
import { useKeepsTypedText } from "../../../lib/admin-command";
import {
  CLOSING_REASON_REQUIRED, EXTENSION_HOURS, NOTE_REQUIRED, OPENING_REASON_LABELS, REVIEW_STALE, REVIEW_STATE_LABELS, REVIEW_STATE_TONES, TEXT_LIMIT, closingBlocked, extensionBlocked, extensionProblems,
  isOpenCase, parseReviewDetail, remainingWords, stepFacts, stepWord, windowEnd, type ReviewDetail, type ReviewStep,
} from "../../../lib/confirmation-review-view";
import { MARKET_REASON_LABELS, labelOf, marketErrorLabel, marketTs } from "../../../lib/market-admin-labels";
import { useAdminRead } from "../../../lib/use-admin-read";
import { useMarketCapabilities, type MarketCapabilities } from "../../../lib/use-market-admin";
import { usePageTab } from "../../../lib/use-page-tab";
import { useRequestStep, type RequestStep } from "../../../lib/use-request-step";

const TITLE = "پروندهٔ تأیید نتیجه";
const WORDS = { forbidden: "مجوز این بخش برای حساب شما ثبت نشده است.", missing: "برای این تخصیص پرونده‌ای پیدا نشد." };
const NO_KEY = "مجوز این کار برای حساب شما ثبت نشده است.";
const TABS = ["history", "note", "extension", "closing"] as const;
type Tab = (typeof TABS)[number];

type FormProps = RequestStep & { onEdited: (edited: boolean) => void };

/** Typed text marks its tab, asks before the page is left and outlives the end of the session. */
function useTyped(typed: boolean, onEdited: (edited: boolean) => void) {
  useKeepsTypedText(typed);
  useEffect(() => {
    onEdited(typed);
    return () => onEdited(false);
  }, [typed, onEdited]);
}

function NoteForm({ onEdited, ...step }: FormProps) {
  const { busy, error, send } = useRequestStep(step);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  useTyped(note !== "", onEdited);

  async function submit() {
    if (note.trim().length < 3) return setProblem(NOTE_REQUIRED);
    if (await send("notes", { note: note.trim() }, "یادداشت ثبت شد.")) setNote("");
  }
  return (
    <div className={legal.fields}>
      <p>یادداشت فقط در سابقهٔ همین پرونده می‌ماند. وضعیت و مهلت‌ها را عوض نمی‌کند.</p>
      <TextArea id="review-note" label="یادداشت" hint="نام، شمارهٔ تماس یا اطلاعات هویتی ننویسید. یادداشت ثبت‌شده پاک یا ویرایش نمی‌شود." requirement="required" rows={4} maxLength={TEXT_LIMIT}
        value={note} error={problem} disabled={busy} onChange={(event) => { setNote(event.target.value); setProblem(null); }} />
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      <div><Button variant="primary" disabled={busy} aria-busy={busy} onClick={() => void submit()}>ثبت یادداشت</Button></div>
    </div>
  );
}

function ExtensionForm({ item, onEdited, ...step }: FormProps & { item: ReviewDetail }) {
  const { busy, error, send } = useRequestStep(step);
  const [hours, setHours] = useState("");
  const [reason, setReason] = useState("");
  const [problems, setProblems] = useState<ReturnType<typeof extensionProblems>>({});
  const [asking, setAsking] = useState(false);
  const question = useRef<HTMLParagraphElement>(null);
  useTyped(hours !== "" || reason !== "", onEdited);
  useEffect(() => { if (asking) question.current?.focus(); }, [asking]);

  function ask() {
    const found = extensionProblems(hours, reason);
    setProblems(found);
    if (Object.keys(found).length === 0) setAsking(true);
  }
  async function submit() {
    await send("extension", { hours: Number(hours), reason: reason.trim() }, "مهلت تأیید تمدید شد.");
    setAsking(false);
  }
  return (
    <div className={legal.fields}>
      <p>طرفی که هنوز تأیید نکرده است مهلت تازه می‌گیرد. هر پرونده فقط یک بار تمدید می‌شود.</p>
      <SelectInput id="extension-hours" label="مدت تمدید" hint={`از سقف زمان بررسی نمی‌گذرد: ${marketTs(item.limitAt)}`} requirement="required" value={hours} error={problems.hours} disabled={asking}
        onChange={(event) => { setHours(event.target.value); setProblems({}); }}>
        <option value="">انتخاب کنید</option>
        {EXTENSION_HOURS.map((n) => <option key={n} value={n}>{n.toLocaleString("fa-IR")} ساعت</option>)}
      </SelectInput>
      <TextArea id="extension-reason" label="دلیل تمدید" hint="در سابقهٔ پرونده می‌ماند. نام، شمارهٔ تماس یا اطلاعات هویتی ننویسید." requirement="required" rows={3} maxLength={TEXT_LIMIT}
        value={reason} error={problems.reason} disabled={asking} onChange={(event) => { setReason(event.target.value); setProblems({}); }} />
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      {asking ? (
        <div role="group" aria-label="تمدید مهلت">
          <p ref={question} tabIndex={-1} className={legal.question}>
            <strong>مهلت تأیید این نتیجه تمدید شود؟</strong> {windowEnd(item, Number(hours))} تمدید دوم ممکن نیست.
          </p>
          <div className={records.confirm}>
            <Button variant="ghost" disabled={busy} onClick={() => setAsking(false)}>انصراف</Button>
            <Button variant="primary" disabled={busy} aria-busy={busy} onClick={() => void submit()}>تمدید شود</Button>
          </div>
        </div>
      ) : <div><Button variant="primary" onClick={ask}>تمدید مهلت</Button></div>}
    </div>
  );
}

/** Closing releases the allocation and cannot be undone, so it takes a reason and then a separate yes. */
function ClosingForm({ onEdited, ...step }: FormProps) {
  const { busy, error, send } = useRequestStep(step);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const question = useRef<HTMLParagraphElement>(null);
  useTyped(reason !== "", onEdited);
  useEffect(() => { if (asking) question.current?.focus(); }, [asking]);

  function ask() {
    if (reason.trim().length < 3) return setProblem(CLOSING_REASON_REQUIRED);
    setAsking(true);
  }
  async function submit() {
    await send("cancellation", { reason: reason.trim() }, "پرونده بسته شد و تخصیص آزاد شد.");
    setAsking(false);
  }
  return (
    <div className={legal.fields}>
      <p>پرونده بدون تأیید نتیجه بسته می‌شود و تخصیص آزاد می‌شود. کارمزد و جریمه‌ای ندارد و تخصیص‌های دیگر همین رقابت تغییر نمی‌کنند.</p>
      <TextArea id="closing-reason" label="دلیل بستن" hint="در سابقهٔ پرونده می‌ماند. نام، شمارهٔ تماس یا اطلاعات هویتی ننویسید." requirement="required" rows={3} maxLength={TEXT_LIMIT}
        value={reason} error={problem} disabled={asking} onChange={(event) => { setReason(event.target.value); setProblem(null); }} />
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      {asking ? (
        <div role="group" aria-label="بستن پرونده">
          <p ref={question} tabIndex={-1} className={legal.question}>
            <strong>این پرونده بسته شود؟</strong> برنده آزاد می‌شود، ذخیره‌ای دعوت نمی‌شود و اطلاعات دو طرف افشا نمی‌شود. این کار برگشت ندارد.
          </p>
          <div className={records.confirm}>
            <Button variant="ghost" disabled={busy} onClick={() => setAsking(false)}>انصراف</Button>
            <Button variant="danger" disabled={busy} aria-busy={busy} onClick={() => void submit()}>بسته شود</Button>
          </div>
        </div>
      ) : <div><Button variant="danger" onClick={ask}>بستن پرونده</Button></div>}
    </div>
  );
}

function History({ steps }: { steps: ReviewStep[] }) {
  if (steps.length === 0) return <p>چیزی ثبت نشده است.</p>;
  return (
    <>
      {steps.map((step, index) => {
        const facts = stepFacts(step);
        return (
          <Openable key={`${step.recordedAt} ${index}`} open={index === steps.length - 1 ? true : undefined} name={stepWord(step.step)} sub={marketTs(step.recordedAt)}>
            <Facts>
              {facts ? <Fact label="شرح">{facts}</Fact> : null}
              {step.note !== null ? <Fact label={["extended", "cancelled"].includes(step.step) ? "دلیل" : "متن"}><bdi className={legal.written}>{step.note}</bdi></Fact> : null}
              {step.actorId === "system" ? <Fact label="ثبت‌کننده">سامانه</Fact> : <Fact label="اپراتور" code="long">{step.actorId}</Fact>}
            </Facts>
          </Openable>
        );
      })}
    </>
  );
}

function Case({ id, capabilities }: { id: string; capabilities: MarketCapabilities | null }) {
  const url = `/api/marketplace/result-confirmations/${encodeURIComponent(id)}`;
  const { data, failed, load } = useAdminRead(url, parseReviewDetail, WORDS);
  const [notice, setNotice] = useState<{ tone: "success" | "warning"; text: string } | null>(null);
  // Marks of the tabs only: the shell asks before typed text is left.
  const [edited, setEdited] = useState({ note: false, extension: false, closing: false });
  const markNote = useCallback((note: boolean) => setEdited((now) => ({ ...now, note })), []);
  const markExtension = useCallback((extension: boolean) => setEdited((now) => ({ ...now, extension })), []);
  const markClosing = useCallback((closing: boolean) => setEdited((now) => ({ ...now, closing })), []);
  // A tab that cannot be used now stays in the row and says why; its address opens the record.
  const blocked: Record<Tab, string | null> = {
    history: null,
    note: canRun(capabilities, "result_confirmation.review") ? null : NO_KEY,
    extension: data ? extensionBlocked(data) ?? (canRun(capabilities, "result_confirmation.extend") ? null : NO_KEY) : null,
    closing: data ? closingBlocked(data) ?? (canRun(capabilities, "result_confirmation.cancel") ? null : NO_KEY) : null,
  };
  const [tab, setTab] = usePageTab(TABS.filter((name) => blocked[name] === null), "history");
  const step: RequestStep = {
    url, staleCode: REVIEW_STALE, errorOf: marketErrorLabel,
    onSend: () => setNotice(null),
    onDone: (text) => { setNotice({ tone: "success", text }); void load(); },
    onStale: (code) => { setNotice({ tone: "warning", text: marketErrorLabel(code, 409) }); void load(); },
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
          {data.limitPassedAt && isOpenCase(data) ? (
            <StatusBanner tone="warning">سقف زمان بررسی گذشته است و مهلت تمدید نمی‌شود.</StatusBanner>
          ) : null}
          <Facts summary>
            <Fact label="وضعیت"><Status tone={REVIEW_STATE_TONES[data.state]}><span data-review-state={data.state}>{REVIEW_STATE_LABELS[data.state]}</span></Status></Fact>
            <Fact label="علت بررسی">{labelOf(OPENING_REASON_LABELS, data.openingReason)}</Fact>
            <Fact label="سقف زمان بررسی">{marketTs(data.limitAt)}</Fact>
            {isOpenCase(data) ? <Fact label="زمان مانده هنگام خواندن">{remainingWords(data.remainingSeconds)}</Fact> : null}
            <Fact label="تأیید شرکت‌کننده">{data.participantConfirmedAt ? marketTs(data.participantConfirmedAt) : "انجام نشده"}</Fact>
            <Fact label="تأیید برگزارکننده">{data.organizerConfirmedAt ? marketTs(data.organizerConfirmedAt) : "انجام نشده"}</Fact>
            {data.confirmDeadline ? <Fact label="مهلت تازهٔ تأیید">{marketTs(data.confirmDeadline)}</Fact> : null}
            {data.extension ? <Fact label="تمدید">{data.extension.hours.toLocaleString("fa-IR")} ساعت</Fact> : null}
            {data.establishedAt ? <Fact label="زمان برقراری معامله">{marketTs(data.establishedAt)}</Fact> : null}
            {data.releasedAt ? <Fact label="زمان آزادشدن">{marketTs(data.releasedAt)}</Fact> : null}
            {data.releaseReason ? <Fact label="علت آزادشدن">{labelOf(MARKET_REASON_LABELS, data.releaseReason)}</Fact> : null}
            <Fact label="شناسهٔ تخصیص" code="long">{data.allocationId}</Fact>
          </Facts>
          <div><Link href={`/marketplace/opportunities/${data.opportunityId}`}>فرصت این تخصیص</Link></div>
          <Tabs idBase="review" label={TITLE} value={tab} onChange={setTab} items={[
            { id: "history", label: "سابقه", count: data.steps.length },
            { id: "note", label: "یادداشت", edited: edited.note, disabledReason: blocked.note ?? undefined },
            { id: "extension", label: "تمدید مهلت", edited: edited.extension, disabledReason: blocked.extension ?? undefined },
            { id: "closing", label: "بستن پرونده", edited: edited.closing, disabledReason: blocked.closing ?? undefined },
          ]} />
          <TabPanel idBase="review" id="history" active={tab === "history"}><History steps={data.steps} /></TabPanel>
          <TabPanel idBase="review" id="note" active={tab === "note"}>{blocked.note ?? <NoteForm {...step} onEdited={markNote} />}</TabPanel>
          <TabPanel idBase="review" id="extension" active={tab === "extension"}>{blocked.extension ?? <ExtensionForm {...step} item={data} onEdited={markExtension} />}</TabPanel>
          <TabPanel idBase="review" id="closing" active={tab === "closing"}>{blocked.closing ?? <ClosingForm {...step} onEdited={markClosing} />}</TabPanel>
        </>
      ) : null}
    </Settings>
  );
}

/** One review: its record, a note, the one extension and the closing by hand (D-323, D-353). Nobody can confirm for a party here. */
export default function ConfirmationReviewPage() {
  const router = useRouter();
  const id = typeof router.query.id === "string" ? router.query.id : null;
  const { capabilities, error } = useMarketCapabilities();
  return (
    <>
      <Head>
        <title>{`${TITLE} · همسو ادمین`}</title>
      </Head>
      <AdminShell title={TITLE}>
        <MarketSectionLinks current="confirmations" />
        <MarketGate command="result_confirmation.view" capabilities={capabilities} error={error}>
          {id ? <Case key={id} id={id} capabilities={capabilities} /> : null}
        </MarketGate>
      </AdminShell>
    </>
  );
}
