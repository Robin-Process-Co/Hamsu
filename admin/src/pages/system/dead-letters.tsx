import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AdminShell } from "../../components/AdminShell";
import { SIGNED_OUT_NOTE, SUPER_ADMIN_ONLY } from "../../components/RequestLists";
import styles from "../../components/legal/legal.module.css";
import { Button } from "../../components/ui/Button";
import { SelectInput, TextArea } from "../../components/ui/Field";
import { Openable } from "../../components/ui/Record";
import { Beside, Folder, Group, SheetBody, Strip, Term, Terms } from "../../components/ui/Sheet";
import { Status } from "../../components/ui/Status";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { TabPanel, Tabs } from "../../components/ui/Tabs";
import { sendAdminCommand, useCommandHold, useKeepsTypedText, type CommandReply } from "../../lib/admin-command";
import { formatAdminDateTime } from "../../lib/admin-date";
import {
  causeName, DEAD_LETTER_SERVICES, deadLetterError, endUnknown, eventName, isOfOpportunity, needsOpportunityLook, parseDeadLetters, parseReplayRequest, parseReplayRequests, PLACES, READ_CODES, REASON_MAX, reasonProblem, refusalState, refusalText, REQUEST_LIMIT, requestState,
  sameEvent, staysAsShown, waitingRequest, type DeadLetter, type DeadLetterList, type DeadLetterService, type ReplayRequest, type ReplayRequestList,
} from "../../lib/dead-letter-view";
import { shortId } from "../../lib/test-account-view";
import { useAdminAccess } from "../../lib/use-admin-access";
import { useAdminRead } from "../../lib/use-admin-read";
import { useEditedTabs, usePageTab } from "../../lib/use-page-tab";

const TITLE = "رویدادهای ناموفق";
const API = "/api/marketplace/dead-letters";
const WORDS = { forbidden: SUPER_ADMIN_ONLY, missing: "این بخش روی سرور پیدا نشد.", codes: READ_CODES };
const TABS = ["events", "requests"] as const;
const count = (value: number) => value.toLocaleString("fa-IR");

/** Sends one command to the chosen service; `path` follows the address of its requests. */
type Send = (path: string, body: Record<string, string | null>) => Promise<CommandReply>;
type Notice = { tone: "success" | "warning"; text: string };

/** Which event of which record. Its content is never shown: the service does not give it. */
function EventTerms({ of, opportunity, service }: { service: DeadLetterService; of: Pick<DeadLetter, "eventId" | "eventType" | "aggregateId" | "eventTime">; opportunity: boolean }) {
  return (
    <>
      {opportunity && of.aggregateId
        ? <Term label={PLACES[service].record}><Link href={`${PLACES[service].path}/${of.aggregateId}`}><bdi dir="ltr">{shortId(of.aggregateId)}</bdi></Link></Term>
        : <Term label="شناسهٔ رکورد" code wide>{of.aggregateId}</Term>}
      <Term label="زمان رویداد">{of.eventTime ? formatAdminDateTime(of.eventTime, { seconds: true }) : null}</Term>
      <Term label="نوع" code wide>{of.eventType}</Term>
      <Term label="شناسهٔ رویداد" code wide>{of.eventId}</Term>
    </>
  );
}

/** Stays beside the event, and before its confirmation, until a later run has a known end, whatever the queue says meanwhile. */
function LookFirst({ opportunityId, service }: { opportunityId: string | null; service: DeadLetterService }) {
  const state = `وضعیت ${PLACES[service].record}`;
  return (
    <StatusBanner tone="warning">
      نتیجهٔ اجرای پیشین این رویداد روشن نیست و شاید تغییر انجام شده باشد. پیش از اجرای دوباره، {opportunityId
        ? <Link href={`${PLACES[service].path}/${opportunityId}`}>{state}</Link> : state} را ببینید.
    </StatusBanner>
  );
}

/** Step 1. It records who wants to apply which event again and why, and applies nothing. */
function Ask(props: {
  service: DeadLetterService; send: Send;
  letter: DeadLetter | null; letters: readonly DeadLetter[]; requests: readonly ReplayRequest[];
  onEdited: (edited: boolean) => void; onAsked: () => void; onShow: () => void; onBehind: (text: string) => void;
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
    const reply = await props.send("", { eventId: chosen.eventId, sha256: chosen.sha256, reason: reason.trim() });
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
        {signedOut ? <p>{SIGNED_OUT_NOTE}</p> : <Terms><EventTerms service={props.service} of={letter} opportunity={isOfOpportunity(letter)} /></Terms>}
        {!signedOut && endUnknown(letter, props.requests) ? <LookFirst service={props.service} opportunityId={letter.aggregateId} /> : null}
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

function Events(props: { service: DeadLetterService; list: DeadLetterList; requests: readonly ReplayRequest[]; onChoose: (letter: DeadLetter) => void; onShow: () => void }) {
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
            {endUnknown(letter, props.requests) ? <LookFirst service={props.service} opportunityId={letter.aggregateId} /> : null}
            {letter.refusal !== null ? <p>{refusalText(letter.refusal)}</p> : null}
            <Terms>
              <EventTerms service={props.service} of={letter} opportunity={isOfOpportunity(letter)} />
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
function Confirm(props: { service: DeadLetterService; send: Send; request: ReplayRequest; lookFirst: boolean; onEnd: (notice: Notice) => void }) {
  const { request } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    setBusy(true);
    setError(null);
    const reply = await props.send(`/${encodeURIComponent(request.commandId)}/confirm`, {});
    setBusy(false);
    if (reply.kind === "ok") {
      const end = parseReplayRequest(reply.body);
      if (!end) return props.onEnd({ tone: "warning", text: "پاسخ سرویس خوانده نشد. نتیجه را در فهرست درخواست‌ها ببینید." });
      const { text, meaning, tone } = requestState(end, PLACES[props.service].record);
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
          <EventTerms service={props.service} of={request} opportunity />
          <Term label="دلیل" wide><bdi className={styles.written}>{request.reason}</bdi></Term>
          <Term label="درخواست‌کننده" code wide>{request.requestedBy}</Term>
        </Terms>
        {props.lookFirst ? <LookFirst service={props.service} opportunityId={request.aggregateId} /> : null}
        {needsOpportunityLook(props.service, request.eventType) ? (
          <StatusBanner tone="warning">
            پیش از تأیید، <Link href={`/marketplace/opportunities/${request.aggregateId}`}>صفحهٔ فرصت</Link> را ببینید. اگر فرصت لغو شده است، این رویداد را اجرا نکنید. پیامی از صف که خوانا نیست هم شاید لغو همین فرصت باشد.
          </StatusBanner>
        ) : null}
        <p>با تأیید، سرویس این رویداد را یک بار روی {PLACES[props.service].record} اجرا می‌کند و پیام را از صف برمی‌دارد. این کار برگشت ندارد. فقط درخواست‌کننده می‌تواند تأیید کند.</p>
        <p>مهلت تأیید {formatAdminDateTime(request.confirmBy, { seconds: true })} است. اگر تأیید نکنید، درخواست خودبه‌خود باطل می‌شود.</p>
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        <div><Button variant="danger" disabled={busy} aria-busy={busy} onClick={() => void send()}>تأیید و اجرا</Button></div>
      </div>
    </Group>
  );
}

function Requests(props: { service: DeadLetterService; send: Send; list: ReplayRequestList; onEnd: (notice: Notice) => void }) {
  const signedOut = useCommandHold().phase === "signed_out";
  const { open, commands } = props.list;
  if (signedOut) return <SheetBody><p>{SIGNED_OUT_NOTE}</p></SheetBody>;
  if (commands.length === 0) return <SheetBody><p>هنوز درخواستی ثبت نشده است.</p></SheetBody>;
  const waiting = open ? commands.filter((entry) => entry.state === "requested") : [];
  const rest = commands.filter((entry) => !waiting.includes(entry));
  return (
    <>
      {waiting.map((entry) => <Confirm key={entry.commandId} request={entry} service={props.service} lookFirst={endUnknown(entry, commands)} send={props.send} onEnd={props.onEnd} />)}
      {rest.length > 0 ? (
        <SheetBody>
          {commands.length >= REQUEST_LIMIT ? <p>فقط {count(REQUEST_LIMIT)} درخواست تازه‌تر نشان داده شده است.</p> : null}
          <div>{rest.map((entry) => {
            const state = requestState(entry, PLACES[props.service].record);
            return (
              <Openable key={entry.commandId} name={eventName(entry.eventType)} sub={`درخواست: ${formatAdminDateTime(entry.requestedAt)}`} state={<Status tone={state.tone}>{state.text}</Status>}>
                <p>{state.meaning}</p>
                <Terms>
                  <EventTerms service={props.service} of={entry} opportunity />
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

/** One service. Another one is a page of its own state: nothing that was read or chosen here stays. */
function DeadLetters({ service, onService, onLocked }: { service: DeadLetterService; onService: (service: DeadLetterService) => void; onLocked: (locked: boolean) => void }) {
  const query = `?service=${service}`;
  const [tab, setTab] = usePageTab(TABS, "events");
  const hold = useCommandHold().phase;
  const signedOut = hold === "signed_out";
  const requests = useAdminRead(`${API}/commands${query}`, parseReplayRequests, WORDS);
  useReadAtDeadline(requests.data, requests.load);
  // Each reading of the queue takes its messages for a moment: only for a server that offers this, and only once its tab was opened.
  const open = requests.data?.open === true;
  const [wanted, setWanted] = useState(false);
  useEffect(() => { if (open && tab === "events") setWanted(true); }, [open, tab]);
  const events = useAdminRead(open && wanted ? `${API}${query}` : null, parseDeadLetters, WORDS);
  const [reading, setReading] = useState(false);
  const [chosen, setChosen] = useState<DeadLetter | null>(null);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [edited, mark] = useEditedTabs();
  const onEdited = useCallback((on: boolean) => mark("events", on), [mark]);

  // What was typed, sent or left unknown belongs to this service, and only its own state shows what became of it.
  const locked = hold !== "none" || sending || Boolean(edited.events);
  useEffect(() => onLocked(locked), [onLocked, locked]);

  async function readEvents() {
    setReading(true);
    await events.load();
    setReading(false);
  }
  const readBoth = () => { void requests.load(); void readEvents(); };
  const send: Send = async (path, body) => {
    setNotice(null);
    setSending(true);
    const reply = await sendAdminCommand(`${API}/commands${path}${query}`, body);
    setSending(false);
    return reply;
  };
  const show = () => setTab("requests");
  const list = requests.data;
  return (
    <div className={styles.stack}>
      <SelectInput label="سرویس" value={service} disabled={locked}
        hint={edited.events ? "برای دیدن سرویس دیگر، نخست درخواست را ثبت کنید یا نوشتهٔ خود را پاک کنید." : undefined}
        onChange={(event) => onService(event.target.value as DeadLetterService)}>
        {DEAD_LETTER_SERVICES.map((id) => <option key={id} value={id}>{PLACES[id].service}</option>)}
      </SelectInput>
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
                  <Ask service={service} send={send} letter={chosen} letters={events.data?.letters ?? []} requests={list.commands} onEdited={onEdited} onShow={show}
                    onAsked={() => { setChosen(null); setNotice({ tone: "success", text: "درخواست ثبت شد. هنوز چیزی اجرا نشده است؛ آن را تا ۱۵ دقیقه تأیید کنید." }); show(); void requests.load(); }}
                    onBehind={(text) => { setNotice({ tone: "warning", text }); readBoth(); }} />
                )}>
                  {events.data ? <Events service={service} list={events.data} requests={list.commands} onChoose={setChosen} onShow={show} /> : null}
                </Beside>
              ) : null}
              {open && !signedOut && (events.data || events.failed) ? (
                <SheetBody><div><Button variant="secondary" disabled={reading} aria-busy={reading} onClick={() => void readEvents()}>خواندن دوبارهٔ صف</Button></div></SheetBody>
              ) : null}
            </TabPanel>
            <TabPanel idBase="dead-letters" id="requests" active={tab === "requests"}>
              <Requests service={service} send={send} list={list} onEnd={(found) => { setNotice(found); readBoth(); }} />
            </TabPanel>
          </Folder>
        </>
      ) : null}
    </div>
  );
}

/**
 * The address names the service, and Back or the menu entry of this page can change it at any time. A change that
 * comes while the shown service is locked is not followed, neither then nor later: the address is put back.
 */
function Services() {
  const [asked, ask] = usePageTab(DEAD_LETTER_SERVICES, "opportunity", "group");
  const [seen, setSeen] = useState(asked);
  const [shown, setShown] = useState(asked);
  const [locked, setLocked] = useState(false);
  if (asked !== seen) {
    setSeen(asked);
    if (!locked) setShown(asked);
  }
  const putBack = useRef(() => undefined as void);
  putBack.current = () => { if (asked !== shown) ask(shown); };
  useEffect(() => putBack.current(), [asked, shown]);
  // A second quick Back can overtake the putting back, without another change of the service in the address.
  const { events } = useRouter();
  useEffect(() => {
    const settled = () => putBack.current();
    events.on("routeChangeComplete", settled);
    return () => events.off("routeChangeComplete", settled);
  }, [events]);
  return <DeadLetters key={shown} service={shown} onService={(next) => { setShown(next); ask(next); }} onLocked={setLocked} />;
}

/** Events that a service could not apply. It checks the authority, the event and both steps itself. */
export default function DeadLettersPage() {
  const access = useAdminAccess();
  return (
    <>
      <Head>
        <title>{`${TITLE} · همسو ادمین`}</title>
      </Head>
      <AdminShell title={TITLE} support="رویدادهایی که سرویس فرصت‌ها یا رقابت‌ها اجرا نکرده است، و اجرای دوبارهٔ یک رویداد غیرمالی.">
        {access.phase === "ready" && !access.isSingletonSuperAdmin ? <StatusBanner tone="error">{SUPER_ADMIN_ONLY}</StatusBanner> : null}
        {access.phase === "ready" && access.isSingletonSuperAdmin ? <Services /> : null}
      </AdminShell>
    </>
  );
}
