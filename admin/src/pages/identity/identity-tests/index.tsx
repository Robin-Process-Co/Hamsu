import Head from "next/head";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { SIGNED_OUT_NOTE, SUPER_ADMIN_ONLY } from "../../../components/RequestLists";
import styles from "../../../components/legal/legal.module.css";
import { Button } from "../../../components/ui/Button";
import { SelectInput, TextArea, TextInput } from "../../../components/ui/Field";
import { Entries, Openable } from "../../../components/ui/Record";
import records from "../../../components/ui/Records.module.css";
import { Beside, Folder, Group, SheetBody, Strip, Term, Terms } from "../../../components/ui/Sheet";
import { Status } from "../../../components/ui/Status";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { TabPanel, Tabs } from "../../../components/ui/Tabs";
import { sendAdminCommand, useCommandHold, useKeepsTypedText } from "../../../lib/admin-command";
import { formatAdminDateTime } from "../../../lib/admin-date";
import {
  askedAt, COST_LIMIT, hourChoices, identityTestError, KEPT, LIST_LIMIT, openProblems, readIdentityTests, stepName, testState, untilNextRead,
  type IdentityTest, type IdentityTestReading,
} from "../../../lib/identity-test-view";
import { REASON_LIMIT, reasonProblem, shortId } from "../../../lib/test-account-view";
import { useAdminAccess } from "../../../lib/use-admin-access";
import { useAdminRead } from "../../../lib/use-admin-read";
import { useEditedTabs, usePageTab } from "../../../lib/use-page-tab";
import { useRequestStep } from "../../../lib/use-request-step";

const TITLE = "نوبت‌های احراز هویت";
const API = "/api/identity/identity-tests";
const WORDS = { forbidden: SUPER_ADMIN_ONLY, missing: "فهرست پیدا نشد." };
const TABS = ["current", "ended", "open"] as const;
const ONCE = "هر مرحله برای یک حساب در ۳۰ روز فقط یک بار پرسیده می‌شود. پرسشی که پاسخ آن نرسیده هم مصرف‌شده است، چون شاید هزینهٔ آن حساب شود. تا ۳۰ روز پس از آخرین پرسش، نوبت تازه‌ای برای همین حساب باز نمی‌شود.";
const CODES = "برای تأیید شمارهٔ همراه، هر حساب در ۳۰ روز حداکثر دو کد پیامکی می‌گیرد و بیرون از نوبت هیچ کدی فرستاده نمی‌شود. تا وقتی هر دو کد مصرف شده‌اند، نوبت تازه‌ای هم باز نمی‌شود.";
const count = (value: number) => value.toLocaleString("fa-IR");

/** What was asked in one entry. It never says what was answered: that is in the case of the person. */
function Asked({ entry, steps }: { entry: IdentityTest; steps: string[] }) {
  return (
    <Entries empty="چیزی پرسیده نشده است." items={[...new Set([...steps, ...entry.asked.map((question) => question.step)])].map((step) => {
      const at = askedAt(entry, step);
      return { key: step, name: stepName(step), state: <Status tone="plain">{at ? `پرسیده شد، ${formatAdminDateTime(at)}` : "پرسیده نشده"}</Status> };
    })} />
  );
}

function Written({ entry }: { entry: IdentityTest }) {
  return (
    <Terms>
      <Term label="حساب"><Link href={`/identity/parties/users/${entry.userAccountId}`}><bdi dir="ltr">{shortId(entry.userAccountId)}</bdi></Link></Term>
      <Term label="بازکننده" code>{entry.openedBy}</Term>
      <Term label="محل تأیید هزینه" wide><bdi className={styles.written}>{entry.costApproval}</bdi></Term>
      <Term label="دلیل" wide><bdi className={styles.written}>{entry.reason}</bdi></Term>
      <Term label="بسته‌شده به دست" code>{entry.endedBy}</Term>
      <Term label="دلیل بستن" wide>{entry.endReason ? <bdi className={styles.written}>{entry.endReason}</bdi> : null}</Term>
    </Terms>
  );
}

type Notice = { tone: "success" | "warning"; text: string };

/** Ends the open entry at once; the question comes before it is sent. Possible while the function is switched off too. */
function End(props: { id: string; onEdited: (edited: boolean) => void; onNotice: (notice: Notice | null) => void; reload: () => void }) {
  const { busy, error, send } = useRequestStep({
    url: `${API}/${encodeURIComponent(props.id)}`, staleCode: ["IDENTITY_TEST_ENDED", "IDENTITY_TEST_NOT_FOUND"], errorOf: identityTestError,
    onSend: () => props.onNotice(null),
    onDone: (text) => { props.onNotice({ tone: "success", text }); props.reload(); },
    onStale: (code) => { props.onNotice({ tone: "warning", text: identityTestError(code, 409) }); props.reload(); },
  });
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | undefined>();
  const [asking, setAsking] = useState(false);
  const question = useRef<HTMLParagraphElement>(null);
  const typed = reason !== "";
  const { onEdited } = props;
  useKeepsTypedText(typed);
  useEffect(() => {
    onEdited(typed);
    return () => onEdited(false);
  }, [onEdited, typed]);
  useEffect(() => { if (asking) question.current?.focus(); }, [asking]);

  function ask() {
    const found = reasonProblem(reason);
    setProblem(found);
    if (!found) setAsking(true);
  }
  return (
    <Group title="بستن نوبت">
      <div className={styles.fields}>
        <p>پس از بستن، چیز تازه‌ای پرسیده نمی‌شود. پرسشی که همین حالا در راه است برنمی‌گردد.</p>
        <TextArea label="دلیل بستن" hint={KEPT} requirement="required" rows={2} maxLength={REASON_LIMIT} value={reason} error={problem} disabled={asking}
          onChange={(event) => { setReason(event.target.value); setProblem(undefined); }} />
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        {asking ? (
          <div role="group" aria-label="بستن نوبت">
            <p ref={question} tabIndex={-1} className={styles.question}><strong>این نوبت بسته شود؟</strong> اگر چیزی دربارهٔ این حساب پرسیده شده باشد، تا ۳۰ روز پس از آخرین پرسش نوبت تازه‌ای برایش باز نمی‌شود. نوبت بی‌پرسش هم یکی از سه نوبت این ۳۰ روز است.</p>
            <div className={records.confirm}>
              <Button variant="ghost" disabled={busy} onClick={() => setAsking(false)}>انصراف</Button>
              <Button variant="danger" disabled={busy} aria-busy={busy}
                onClick={() => void send("end", { reason: reason.trim() }, "نوبت بسته شد.").then((done) => { setAsking(false); if (done) setReason(""); })}>بسته شود</Button>
            </div>
          </div>
        ) : <div><Button variant="secondary" onClick={ask}>بستن این نوبت</Button></div>}
      </div>
    </Group>
  );
}

/**
 * Opens the time for one account. It asks the provider nothing by itself.
 * `running`: the entry that is open now, perhaps by a request of this form whose answer was lost.
 */
function Open(props: { maxHours: number; running: IdentityTest | null; onShow: () => void; onEdited: (edited: boolean) => void; onSend: () => void; onOpened: () => void; onBehind: () => void }) {
  const choices = hourChoices(props.maxHours);
  const [account, setAccount] = useState("");
  const [hours, setHours] = useState(String(choices.includes(2) ? 2 : choices[0] ?? 1));
  const [cost, setCost] = useState("");
  const [reason, setReason] = useState("");
  const [problems, setProblems] = useState<ReturnType<typeof openProblems>>({});
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const question = useRef<HTMLParagraphElement>(null);
  const { running } = props;
  const typed = account !== "" || cost !== "" || reason !== "";
  const { onEdited } = props;
  useKeepsTypedText(typed);
  useEffect(() => onEdited(typed), [onEdited, typed]);
  useEffect(() => { if (asking) question.current?.focus(); }, [asking]);

  function ask() {
    const found = openProblems(account, cost, reason);
    setProblems(found);
    setError(null);
    if (Object.keys(found).length === 0) setAsking(true);
  }
  async function send() {
    setBusy(true);
    setError(null);
    props.onSend();
    const reply = await sendAdminCommand(API, { userAccountId: account.trim(), hours: Number(hours), costApproval: cost.trim(), reason: reason.trim() });
    setBusy(false);
    setAsking(false);
    if (reply.kind === "ok") {
      setAccount("");
      setCost("");
      setReason("");
      return props.onOpened();
    }
    if (reply.kind !== "refused") return setError(reply.message || null);
    setError(reply.message ?? identityTestError(reply.code, reply.status));
    if (reply.code === "IDENTITY_TESTS_CLOSED" || reply.code === "IDENTITY_TEST_RUNNING") props.onBehind();
  }

  return (
    <div className={styles.fields}>
      <p>نوبت برای احراز هویت واقعی یک شخص ایرانی با حساب خودش است. اطلاعات هویتی را فقط خود شخص و فقط در بخش کاربری وارد می‌کند.</p>
      <p>باز کردن نوبت چیزی نمی‌پرسد و هیچ سرویسی را روشن نمی‌کند. رضایت شخص، روشن بودن سرویس‌ها و بررسی کارشناس همچنان لازم است. {CODES}</p>
      <p>احراز هویت را عصر شروع نکنید. سرویس ویدیو احتمالاً حدود ساعت ۲۳ تا ۷ صبح به وقت تهران بسته است.</p>
      <TextInput label="شناسهٔ حساب" hint="شناسهٔ ۳۶ نویسه‌ای را از صفحهٔ همان کاربر در «کاربران و شرکت‌ها» بردارید." requirement="required" ltr autoComplete="off"
        value={account} error={problems.account} disabled={asking} onChange={(event) => { setAccount(event.target.value); setProblems({}); }} />
      <SelectInput label="مدت" requirement="required" value={hours} disabled={asking} onChange={(event) => setHours(event.target.value)}>
        {choices.map((choice) => <option key={choice} value={choice}>{count(choice)} ساعت</option>)}
      </SelectInput>
      <TextInput label="محل تأیید هزینه" hint={`بنویسید قیمت و سقف هزینه کجا تأیید شده است. ${KEPT}`} requirement="required" autoComplete="off" maxLength={COST_LIMIT}
        value={cost} error={problems.cost} disabled={asking} onChange={(event) => { setCost(event.target.value); setProblems({}); }} />
      <TextArea label="دلیل" hint={KEPT} requirement="required" rows={2} maxLength={REASON_LIMIT}
        value={reason} error={problems.reason} disabled={asking} onChange={(event) => { setReason(event.target.value); setProblems({}); }} />
      {error && !running ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      {running ? (
        <>
          <StatusBanner tone="warning">{running.userAccountId === account.trim().toLowerCase()
            ? "برای همین حساب اکنون یک نوبت باز است. شاید درخواست خودتان آن را باز کرده باشد. دوباره نفرستید و آن را نبندید، مگر آنکه بخواهید احراز هویت متوقف شود."
            : "اکنون نوبت حساب دیگری باز است. تا پایان آن نوبت تازه‌ای باز نمی‌شود. نوشته‌های شما در همین صفحه می‌ماند."}</StatusBanner>
          <div><Button variant="primary" onClick={props.onShow}>دیدن نوبت جاری</Button></div>
        </>
      ) : asking ? (
        <div role="group" aria-label="باز کردن نوبت">
          <p ref={question} tabIndex={-1} className={styles.question}><strong>نوبت این حساب برای {count(Number(hours))} ساعت باز شود؟</strong> {ONCE}</p>
          <div className={records.confirm}>
            <Button variant="ghost" disabled={busy} onClick={() => setAsking(false)}>انصراف</Button>
            <Button variant="primary" disabled={busy} aria-busy={busy} onClick={() => void send()}>باز شود</Button>
          </div>
        </div>
      ) : <div><Button variant="primary" onClick={ask}>باز کردن نوبت</Button></div>}
    </div>
  );
}

function Current(props: { entry: IdentityTest | null; list: IdentityTestReading; onEdited: (edited: boolean) => void; onNotice: (notice: Notice | null) => void; reload: () => void }) {
  const signedOut = useCommandHold().phase === "signed_out";
  const { entry, list } = props;
  if (!entry) return <SheetBody><p>{signedOut ? SIGNED_OUT_NOTE : "نوبتی باز نیست."}</p></SheetBody>;
  return (
    <Beside aside={<End key={entry.id} id={entry.id} onEdited={props.onEdited} onNotice={props.onNotice} reload={props.reload} />}>
      {signedOut ? <SheetBody><p>{SIGNED_OUT_NOTE}</p></SheetBody> : (
        <>
          <Group title="پرسش‌های این نوبت" note={`${ONCE} ${CODES}`}>
            <Asked entry={entry} steps={list.steps} />
            <p>این وضعیت در {formatAdminDateTime(list.readAt, { seconds: true })} خوانده شده است. شاید پس از آن چیزی پرسیده شده باشد.</p>
            <div><Button variant="secondary" onClick={props.reload}>خواندن وضعیت تازه</Button></div>
          </Group>
          <Group title="شرح نوبت"><Written entry={entry} /></Group>
        </>
      )}
    </Beside>
  );
}

function Ended({ entries, steps }: { entries: IdentityTest[]; steps: string[] }) {
  const signedOut = useCommandHold().phase === "signed_out";
  if (signedOut) return <SheetBody><p>{SIGNED_OUT_NOTE}</p></SheetBody>;
  if (entries.length === 0) return <SheetBody><p>هنوز نوبتی پایان نیافته است.</p></SheetBody>;
  return (
    <SheetBody>
      <div>{entries.map((entry) => {
        const state = testState(entry);
        return (
          <Openable key={entry.id} name={<>حساب <bdi dir="ltr">{shortId(entry.userAccountId)}</bdi></>}
            sub={`از ${formatAdminDateTime(entry.openedAt)} تا ${formatAdminDateTime(entry.endedAt ?? entry.endsAt)}`} state={<Status tone={state.tone}>{state.text}</Status>}>
            <Asked entry={entry} steps={steps} />
            <Written entry={entry} />
          </Openable>
        );
      })}</div>
    </SheetBody>
  );
}

function Lists({ list, reload, onNotice }: { list: IdentityTestReading; reload: () => void; onNotice: (notice: Notice | null) => void }) {
  const [tab, setTab] = usePageTab(TABS, "current");
  const signedOut = useCommandHold().phase === "signed_out";
  const [edited, mark] = useEditedTabs();
  const onOpenEdited = useCallback((on: boolean) => mark("open", on), [mark]);
  const onEndEdited = useCallback((on: boolean) => mark("current", on), [mark]);
  // The service keeps one open at a time on the whole server.
  const current = list.entries.find((entry) => entry.current) ?? null;
  const ended = list.entries.filter((entry) => !entry.current);
  return (
    <>
      {signedOut ? null : (
        <Strip>
          <Term label="روی این سرور">{list.open ? "روشن" : "خاموش"}</Term>
          <Term label="نوبت جاری"><span data-identity-test={current ? "current" : "none"}>{current ? <Status tone={testState(current).tone}>{testState(current).text}</Status> : "ندارد"}</span></Term>
          <Term label="مهلت">{current ? formatAdminDateTime(current.endsAt) : null}</Term>
          <Term label="زمان خواندن">{formatAdminDateTime(list.readAt, { seconds: true })}</Term>
        </Strip>
      )}
      {list.open ? null : (
        <StatusBanner tone="warning">این امکان روی این سرور خاموش است. نوبتی باز نمی‌شود و نوبت جاری هم اثری ندارد. بستن نوبت جاری همچنان ممکن است.</StatusBanner>
      )}
      {list.entries.length >= LIST_LIMIT ? <p>فقط {count(LIST_LIMIT)} نوبت تازه‌تر نشان داده شده است.</p> : null}
      <Folder>
        <Tabs
          items={[
            { id: "current", label: "نوبت جاری", edited: edited.current }, { id: "ended", label: "پایان‌یافته", count: ended.length },
            { id: "open", label: "باز کردن نوبت", edited: edited.open },
          ]}
          value={tab} onChange={setTab} label={TITLE} idBase="identity-tests"
        />
        <TabPanel idBase="identity-tests" id="current" active={tab === "current"}>
          <Current entry={current} list={list} onEdited={onEndEdited} onNotice={onNotice} reload={reload} />
        </TabPanel>
        <TabPanel idBase="identity-tests" id="ended" active={tab === "ended"}><Ended entries={ended} steps={list.steps} /></TabPanel>
        <TabPanel idBase="identity-tests" id="open" active={tab === "open"}>
          <SheetBody>
            {(list.open && !current) || edited.open ? (
              <Open maxHours={list.maxHours} running={signedOut ? null : current} onShow={() => setTab("current")} onEdited={onOpenEdited} onSend={() => onNotice(null)} onBehind={reload}
                onOpened={() => { onNotice({ tone: "success", text: "نوبت باز شد. چیزی پرسیده نشده است؛ شخص باید خودش در بخش کاربری ادامه دهد." }); setTab("current"); reload(); }} />
            ) : <p>{list.open ? "یک نوبت باز است. تا پایان آن نوبت دیگری باز نمی‌شود." : "تا وقتی این امکان روی این سرور خاموش است، نوبتی باز نمی‌شود."}</p>}
          </SheetBody>
        </TabPanel>
      </Folder>
    </>
  );
}

/** Reads again when the operator comes back to the page and when the open entry ends: what it says is true only for a moment. */
function useFreshReading(data: IdentityTestReading | null, load: () => Promise<boolean>) {
  const paused = useCommandHold().phase !== "none";
  const last = useRef(0);
  const endsAt = data?.entries.find((entry) => entry.current)?.endsAt ?? null;
  const readAt = data?.readAt ?? null;
  useEffect(() => {
    if (paused) return undefined;
    const onReturn = () => {
      // Coming back fires both events.
      if (document.visibilityState === "hidden" || Date.now() - last.current < 1000) return;
      last.current = Date.now();
      void load();
    };
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [paused, load]);
  useEffect(() => {
    if (paused || endsAt === null) return undefined;
    const timer = window.setTimeout(() => void load(), untilNextRead(endsAt, Date.now()));
    return () => window.clearTimeout(timer);
  }, [paused, endsAt, readAt, load]);
}

function IdentityTests() {
  const { data, failed, load } = useAdminRead(API, readIdentityTests, WORDS);
  useFreshReading(data, load);
  const [notice, setNotice] = useState<Notice | null>(null);
  return (
    <div className={styles.stack}>
      {notice ? <StatusBanner tone={notice.tone}>{notice.text}</StatusBanner> : null}
      {failed ? (
        <>
          <StatusBanner tone="error">{failed}{data ? " آنچه می‌بینید شاید تازه نباشد." : ""}</StatusBanner>
          <div><Button variant="secondary" onClick={() => void load()}>خواندن دوباره</Button></div>
        </>
      ) : null}
      {!data && !failed ? <p role="status">در حال بارگذاری…</p> : null}
      {data ? <Lists list={data} reload={() => void load()} onNotice={setNotice} /> : null}
    </div>
  );
}

/** The time in which one person's own identity may be checked on Test/Stage. The service checks the authority and the server itself. */
export default function IdentityTestsPage() {
  const access = useAdminAccess();
  return (
    <>
      <Head>
        <title>{`${TITLE} · همسو ادمین`}</title>
      </Head>
      <AdminShell title={TITLE} support="زمان محدود برای احراز هویت واقعی یک شخص در محیط آزمایشی.">
        {access.phase === "ready" && !access.isSingletonSuperAdmin ? <StatusBanner tone="error">{SUPER_ADMIN_ONLY}</StatusBanner> : null}
        {access.phase === "ready" && access.isSingletonSuperAdmin ? <IdentityTests /> : null}
      </AdminShell>
    </>
  );
}
