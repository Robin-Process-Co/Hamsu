import Head from "next/head";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { AdminShell } from "../../components/AdminShell";
import { SIGNED_OUT_NOTE, SUPER_ADMIN_ONLY } from "../../components/RequestLists";
import styles from "../../components/legal/legal.module.css";
import { Button } from "../../components/ui/Button";
import { TextArea } from "../../components/ui/Field";
import { Openable } from "../../components/ui/Record";
import { Beside, Folder, Group, SheetBody, Strip, Term, Terms } from "../../components/ui/Sheet";
import { Status } from "../../components/ui/Status";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { TabPanel, Tabs } from "../../components/ui/Tabs";
import { sendAdminCommand, useCommandHold, useKeepsTypedText } from "../../lib/admin-command";
import { formatAdminDateTime } from "../../lib/admin-date";
import {
  causeName, deadLetterError, endUnknown, eventName, isOfOpportunity, parseDeadLetters, parseReplayRequest, parseReplayRequests, READ_CODES, REASON_MAX, reasonProblem, refusalState, refusalText, REQUEST_LIMIT, requestState,
  sameEvent, staysAsShown, waitingRequest, type DeadLetter, type DeadLetterList, type ReplayRequest, type ReplayRequestList,
} from "../../lib/dead-letter-view";
import { shortId } from "../../lib/test-account-view";
import { useAdminAccess } from "../../lib/use-admin-access";
import { useAdminRead } from "../../lib/use-admin-read";
import { useEditedTabs, usePageTab } from "../../lib/use-page-tab";

const TITLE = "رویدادهای ناموفق";
const API = "/api/marketplace/dead-letters";
/** The one service that answers so far. */
const SERVICE = "?service=opportunity";
const WORDS = { forbidden: SUPER_ADMIN_ONLY, missing: "این بخش روی سرور پیدا نشد.", codes: READ_CODES };
const TABS = ["events", "requests"] as const;
const count = (value: number) => value.toLocaleString("fa-IR");

type Notice = { tone: "success" | "warning"; text: string };

/** Which event of which record. Its content is never shown: the service does not give it. */
function EventTerms({ of, opportunity }: { of: Pick<DeadLetter, "eventId" | "eventType" | "aggregateId" | "eventTime">; opportunity: boolean }) {
  return (
    <>
      {opportunity && of.aggregateId
        ? <Term label="فرصت"><Link href={`/marketplace/opportunities/${of.aggregateId}`}><bdi dir="ltr">{shortId(of.aggregateId)}</bdi></Link></Term>
        : <Term label="شناسهٔ رکورد" code wide>{of.aggregateId}</Term>}
      <Term label="زمان رویداد">{of.eventTime ? formatAdminDateTime(of.eventTime, { seconds: true }) : null}</Term>
      <Term label="نوع" code wide>{of.eventType}</Term>
      <Term label="شناسهٔ رویداد" code wide>{of.eventId}</Term>
    </>
  );
}

/** Stays beside the event, and before its confirmation, until a later run has a known end, whatever the queue says meanwhile. */
function LookFirst({ opportunityId }: { opportunityId: string | null }) {
  return (
    <StatusBanner tone="warning">
      نتیجهٔ اجرای پیشین این رویداد روشن نیست و شاید تغییر انجام شده باشد. پیش از اجرای دوباره، {opportunityId
        ? <Link href={`/marketplace/opportunities/${opportunityId}`}>وضعیت فرصت</Link> : "وضعیت فرصت"} را ببینید.
    </StatusBanner>
  );
}

/** Step 1. It records who wants to apply which event again and why, and applies nothing. */
function Ask(props: {
  letter: DeadLetter | null; letters: readonly DeadLetter[]; requests: readonly ReplayRequest[];
  onEdited: (edited: boolean) => void; onSend: () => void; onAsked: () => void; onShow: () => void; onBehind: (text: string) => void;
}) {
  const signedOut = useCommandHold().phase === "signed_out";
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const start = useRef<HTMLParagraphElement>(null);
  const { letter, onEdited } = props;
  const typed = reason !== "";
  useKeepsTypedText(typed);
  useEffect(() => onEdited(typed), [onEdited, typed]);
  useEffect(() => {
    setError(null);
    if (letter) start.current?.focus();
  }, [letter]);

  if (!letter) {
    return <Group title="اجرای دوباره"><p>برای اجرای دوباره، یک رویداد را از فهرست باز و انتخاب کنید.</p></Group>;
  }
  const waiting = waitingRequest(letter, props.requests);
  const inQueue = props.letters.some((other) => other.refusal === null && sameEvent(other, letter));

  async function send(chosen: DeadLetter) {
    const found = reasonProblem(reason);
    setProblem(found);
    setError(null);
    if (found) return;
    setBusy(true);
    props.onSend();
    const reply = await sendAdminCommand(`${API}/commands${SERVICE}`, { eventId: chosen.eventId, sha256: chosen.sha256, reason: reason.trim() });
    setBusy(false);
    if (reply.kind === "ok") {
      setReason("");
      return props.onAsked();
    }
    if (reply.kind !== "refused") return setError(reply.message || null);
    const text = reply.message ?? deadLetterError(reply.code, reply.status);
    if (staysAsShown(reply.code)) setError(text);
    else props.onBehind(text);
  }
  return (
    <Group title="اجرای دوباره">
      <div className={styles.fields}>
        <p ref={start} tabIndex={-1} className={styles.question}><strong>{signedOut ? "درخواست اجرای دوباره" : `درخواست برای «${eventName(letter.eventType)}»`}</strong></p>
        {signedOut ? <p>{SIGNED_OUT_NOTE}</p> : <Terms><EventTerms of={letter} opportunity={isOfOpportunity(letter)} /></Terms>}
        {!signedOut && endUnknown(letter, props.requests) ? <LookFirst opportunityId={letter.aggregateId} /> : null}
        <p>این گام چیزی را اجرا نمی‌کند. پس از ثبت، ۱۵ دقیقه فرصت دارید همین درخواست را تأیید کنید.</p>
        <TextArea label="دلیل" hint="حداقل ۱۰ نویسه. اطلاعات شخصی هیچ‌کس را ننویسید. این متن برای همیشه می‌ماند." requirement="required" rows={3} maxLength={REASON_MAX}
          value={reason} error={problem} onChange={(event) => { setReason(event.target.value); setProblem(undefined); }} />
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        {waiting && !signedOut ? (
          <>
            <StatusBanner tone="warning">برای همین رویداد یک درخواست منتظر تأیید است. درخواست دیگری نفرستید.</StatusBanner>
            <div><Button variant="primary" onClick={props.onShow}>دیدن درخواست</Button></div>
          </>
        ) : inQueue || signedOut ? (
          <div><Button variant="primary" disabled={busy} aria-busy={busy} onClick={() => void send(letter)}>ثبت درخواست</Button></div>
        ) : <StatusBanner tone="warning">این رویداد دیگر به همان شکل در صف نیست یا اجرای دوبارهٔ آن پذیرفته نمی‌شود.</StatusBanner>}
      </div>
    </Group>
  );
}

function Events(props: { list: DeadLetterList; requests: readonly ReplayRequest[]; onChoose: (letter: DeadLetter) => void; onShow: () => void }) {
  const signedOut = useCommandHold().phase === "signed_out";
  const { letters } = props.list;
  if (signedOut) return <SheetBody><p>{SIGNED_OUT_NOTE}</p></SheetBody>;
  if (letters.length === 0) return <SheetBody><p>رویداد ناموفقی در صف نیست.</p></SheetBody>;
  return (
    <SheetBody>
      <div>{letters.map((letter) => {
        const waiting = waitingRequest(letter, props.requests);
        return (
          <Openable key={`${letter.eventId}:${letter.sha256}`} name={eventName(letter.eventType)}
            sub={letter.deadAt ? `ورود به این صف: ${formatAdminDateTime(letter.deadAt)}` : "زمان ورود به این صف نامشخص است"}
            state={letter.refusal !== null ? <Status tone={refusalState(letter.refusal).tone}>{refusalState(letter.refusal).text}</Status> : waiting ? <Status tone="wait">منتظر تأیید</Status>
              : endUnknown(letter, props.requests) ? <Status tone="unsure">نتیجه نامشخص</Status> : <Status tone="wait">قابل اجرای دوباره</Status>}>
            {endUnknown(letter, props.requests) ? <LookFirst opportunityId={letter.aggregateId} /> : null}
            {letter.refusal !== null ? <p>{refusalText(letter.refusal)}</p> : null}
            <Terms>
              <EventTerms of={letter} opportunity={isOfOpportunity(letter)} />
              <Term label="علت">{causeName(letter.deadReason)}</Term>
              <Term label="پیام‌های یکسان">{letter.copies > 1 ? count(letter.copies) : null}</Term>
            </Terms>
            {letter.refusal !== null ? null : waiting
              ? <div><Button variant="secondary" onClick={props.onShow}>دیدن درخواست</Button></div>
              : <div><Button variant="secondary" onClick={() => props.onChoose(letter)}>انتخاب این رویداد</Button></div>}
          </Openable>
        );
      })}</div>
    </SheetBody>
  );
}

/** Step 2. The service applies the event itself, once at most. */
function Confirm(props: { request: ReplayRequest; lookFirst: boolean; onSend: () => void; onEnd: (notice: Notice) => void }) {
  const { request } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    setBusy(true);
    setError(null);
    props.onSend();
    const reply = await sendAdminCommand(`${API}/commands/${encodeURIComponent(request.commandId)}/confirm${SERVICE}`, {});
    setBusy(false);
    if (reply.kind === "ok") {
      const end = parseReplayRequest(reply.body);
      if (!end) return props.onEnd({ tone: "warning", text: "پاسخ سرویس خوانده نشد. نتیجه را در فهرست درخواست‌ها ببینید." });
      const { text, meaning, tone } = requestState(end);
      return props.onEnd({ tone: tone === "good" || tone === "plain" ? "success" : "warning", text: `${text}. ${meaning}` });
    }
    if (reply.kind !== "refused") return setError(reply.message || null);
    const text = reply.message ?? deadLetterError(reply.code, reply.status);
    if (staysAsShown(reply.code)) setError(text);
    else props.onEnd({ tone: "warning", text });
  }
  return (
    <Group title={`منتظر تأیید: ${eventName(request.eventType)}`}>
      <div className={styles.fields}>
        <Terms>
          <EventTerms of={request} opportunity />
          <Term label="دلیل" wide><bdi className={styles.written}>{request.reason}</bdi></Term>
          <Term label="درخواست‌کننده" code wide>{request.requestedBy}</Term>
        </Terms>
        {props.lookFirst ? <LookFirst opportunityId={request.aggregateId} /> : null}
        <p>با تأیید، سرویس این رویداد را یک بار روی فرصت اجرا می‌کند و پیام را از صف برمی‌دارد. این کار برگشت ندارد. فقط درخواست‌کننده می‌تواند تأیید کند.</p>
        <p>مهلت تأیید {formatAdminDateTime(request.confirmBy, { seconds: true })} است. اگر تأیید نکنید، درخواست خودبه‌خود باطل می‌شود.</p>
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        <div><Button variant="danger" disabled={busy} aria-busy={busy} onClick={() => void send()}>تأیید و اجرا</Button></div>
      </div>
    </Group>
  );
}

function Requests(props: { list: ReplayRequestList; onSend: () => void; onEnd: (notice: Notice) => void }) {
  const signedOut = useCommandHold().phase === "signed_out";
  const { open, commands } = props.list;
  if (signedOut) return <SheetBody><p>{SIGNED_OUT_NOTE}</p></SheetBody>;
  if (commands.length === 0) return <SheetBody><p>هنوز درخواستی ثبت نشده است.</p></SheetBody>;
  const waiting = open ? commands.filter((entry) => entry.state === "requested") : [];
  const rest = commands.filter((entry) => !waiting.includes(entry));
  return (
    <>
      {waiting.map((entry) => <Confirm key={entry.commandId} request={entry} lookFirst={endUnknown(entry, commands)} onSend={props.onSend} onEnd={props.onEnd} />)}
      {rest.length > 0 ? (
        <SheetBody>
          {commands.length >= REQUEST_LIMIT ? <p>فقط {count(REQUEST_LIMIT)} درخواست تازه‌تر نشان داده شده است.</p> : null}
          <div>{rest.map((entry) => {
            const state = requestState(entry);
            return (
              <Openable key={entry.commandId} name={eventName(entry.eventType)} sub={`درخواست: ${formatAdminDateTime(entry.requestedAt)}`} state={<Status tone={state.tone}>{state.text}</Status>}>
                <p>{state.meaning}</p>
                <Terms>
                  <EventTerms of={entry} opportunity />
                  <Term label="تأیید">{entry.confirmedAt ? formatAdminDateTime(entry.confirmedAt, { seconds: true }) : null}</Term>
                  <Term label="پایان">{entry.endedAt ? formatAdminDateTime(entry.endedAt, { seconds: true }) : null}</Term>
                  <Term label="درخواست‌کننده" code wide>{entry.requestedBy}</Term>
                  <Term label="دلیل" wide><bdi className={styles.written}>{entry.reason}</bdi></Term>
                </Terms>
              </Openable>
            );
          })}</div>
        </SheetBody>
      ) : null}
    </>
  );
}

/** A request that waits is read once more when its time is over. The queue itself is never read by a timer. */
function useReadAtDeadline(requests: ReplayRequestList | null, load: () => Promise<boolean>) {
  const paused = useCommandHold().phase !== "none";
  const next = requests?.commands.filter((entry) => entry.state === "requested").map((entry) => entry.confirmBy).sort()[0] ?? null;
  useEffect(() => {
    if (paused || next === null) return undefined;
    const timer = window.setTimeout(() => void load(), Math.max(Date.parse(next) - Date.now(), 0) + 1000);
    return () => window.clearTimeout(timer);
  }, [paused, next, load]);
}

function DeadLetters() {
  const [tab, setTab] = usePageTab(TABS, "events");
  const signedOut = useCommandHold().phase === "signed_out";
  const requests = useAdminRead(`${API}/commands${SERVICE}`, parseReplayRequests, WORDS);
  useReadAtDeadline(requests.data, requests.load);
  // Each reading of the queue takes its messages for a moment: only for a server that offers this, and only once its tab was opened.
  const open = requests.data?.open === true;
  const [wanted, setWanted] = useState(false);
  useEffect(() => { if (open && tab === "events") setWanted(true); }, [open, tab]);
  const events = useAdminRead(open && wanted ? `${API}${SERVICE}` : null, parseDeadLetters, WORDS);
  const [reading, setReading] = useState(false);
  const [chosen, setChosen] = useState<DeadLetter | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [edited, mark] = useEditedTabs();
  const onEdited = useCallback((on: boolean) => mark("events", on), [mark]);

  async function readEvents() {
    setReading(true);
    await events.load();
    setReading(false);
  }
  const readBoth = () => { void requests.load(); void readEvents(); };
  const clear = () => setNotice(null);
  const show = () => setTab("requests");
  const list = requests.data;
  return (
    <div className={styles.stack}>
      {notice ? <StatusBanner tone={notice.tone}>{notice.text}</StatusBanner> : null}
      {requests.failed ? (
        <>
          <StatusBanner tone="error">{requests.failed}{list ? " آنچه می‌بینید شاید تازه نباشد." : ""}</StatusBanner>
          <div><Button variant="secondary" onClick={() => void requests.load()}>خواندن دوباره</Button></div>
        </>
      ) : null}
      {!list && !requests.failed ? <p role="status">در حال بارگذاری…</p> : null}
      {list ? (
        <>
          {signedOut ? null : (
            <Strip>
              <Term label="سرویس">فرصت‌ها</Term>
              <Term label="روی این سرور"><span data-replay={open ? "open" : "closed"}>{open ? "روشن" : "خاموش"}</span></Term>
              <Term label="در صف">{open && events.data ? count(events.data.letters.length) : null}</Term>
              <Term label="زمان خواندن صف">{open && events.data ? formatAdminDateTime(events.data.readAt, { seconds: true }) : null}</Term>
            </Strip>
          )}
          {open ? null : <StatusBanner tone="warning">اجرای دوباره روی این سرور خاموش است. صف خوانده نمی‌شود و درخواستی ثبت یا تأیید نمی‌شود. درخواست‌های پیشین دیده می‌شوند.</StatusBanner>}
          <Folder>
            <Tabs
              items={[
                { id: "events", label: "رویدادها", edited: edited.events, count: !signedOut && open && !edited.events ? events.data?.letters.length : undefined },
                { id: "requests", label: "درخواست‌ها", count: signedOut ? undefined : list.commands.length },
              ]}
              value={tab} onChange={setTab} label={TITLE} idBase="dead-letters"
            />
            <TabPanel idBase="dead-letters" id="events" active={tab === "events"}>
              {events.failed && open ? <SheetBody><StatusBanner tone="error">{events.failed}{events.data ? " آنچه می‌بینید شاید تازه نباشد." : ""}</StatusBanner></SheetBody> : null}
              {open && !events.data && !events.failed ? <SheetBody><p role="status">در حال خواندن صف…</p></SheetBody> : null}
              {!open && !edited.events ? <SheetBody><p>تا وقتی این امکان خاموش است، صف از این صفحه خوانده نمی‌شود.</p></SheetBody> : null}
              {events.data || edited.events ? (
                <Beside aside={(
                  <Ask letter={chosen} letters={events.data?.letters ?? []} requests={list.commands} onEdited={onEdited} onSend={clear} onShow={show}
                    onAsked={() => { setChosen(null); setNotice({ tone: "success", text: "درخواست ثبت شد. هنوز چیزی اجرا نشده است؛ آن را تا ۱۵ دقیقه تأیید کنید." }); show(); void requests.load(); }}
                    onBehind={(text) => { setNotice({ tone: "warning", text }); readBoth(); }} />
                )}>
                  {events.data ? <Events list={events.data} requests={list.commands} onChoose={setChosen} onShow={show} /> : null}
                </Beside>
              ) : null}
              {open && !signedOut && (events.data || events.failed) ? (
                <SheetBody><div><Button variant="secondary" disabled={reading} aria-busy={reading} onClick={() => void readEvents()}>خواندن دوبارهٔ صف</Button></div></SheetBody>
              ) : null}
            </TabPanel>
            <TabPanel idBase="dead-letters" id="requests" active={tab === "requests"}>
              <Requests list={list} onSend={clear} onEnd={(found) => { setNotice(found); readBoth(); }} />
            </TabPanel>
          </Folder>
        </>
      ) : null}
    </div>
  );
}

/** Events that the service could not apply. It checks the authority, the event and both steps itself. */
export default function DeadLettersPage() {
  const access = useAdminAccess();
  return (
    <>
      <Head>
        <title>{`${TITLE} · همسو ادمین`}</title>
      </Head>
      <AdminShell title={TITLE} support="رویدادهایی که سرویس فرصت‌ها اجرا نکرده است، و اجرای دوبارهٔ یک رویداد غیرمالی.">
        {access.phase === "ready" && !access.isSingletonSuperAdmin ? <StatusBanner tone="error">{SUPER_ADMIN_ONLY}</StatusBanner> : null}
        {access.phase === "ready" && access.isSingletonSuperAdmin ? <DeadLetters /> : null}
      </AdminShell>
    </>
  );
}
