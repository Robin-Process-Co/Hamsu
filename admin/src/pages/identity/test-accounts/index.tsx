import Head from "next/head";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { SIGNED_OUT_NOTE, SUPER_ADMIN_ONLY } from "../../../components/RequestLists";
import styles from "../../../components/legal/legal.module.css";
import { Button } from "../../../components/ui/Button";
import { SelectInput, TextArea, TextInput } from "../../../components/ui/Field";
import records from "../../../components/ui/Records.module.css";
import { Flush, Folder, SheetBody, Strip, Term } from "../../../components/ui/Sheet";
import { Status } from "../../../components/ui/Status";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { TabPanel, Tabs } from "../../../components/ui/Tabs";
import { sendAdminCommand, useCommandHold, useKeepsTypedText } from "../../../lib/admin-command";
import { formatAdminDateTime } from "../../../lib/admin-date";
import {
  addProblems, dayChoices, entryState, LIST_LIMIT, parseTestAccounts, REASON_LIMIT, shortId, testAccountError,
  type TestAccount, type TestAccountList,
} from "../../../lib/test-account-view";
import { useAdminAccess } from "../../../lib/use-admin-access";
import { useAdminRead } from "../../../lib/use-admin-read";
import { useEditedTabs, usePageTab } from "../../../lib/use-page-tab";

const TITLE = "حساب‌های آزمایشی";
const API = "/api/identity/test-accounts";
const WORDS = { forbidden: SUPER_ADMIN_ONLY, missing: "فهرست پیدا نشد." };
const TABS = ["current", "ended", "add"] as const;
const LASTING = "نشان «حساب آزمایشی» پس از پایان مدت هم روی حساب می‌ماند و دیگر هیچ استعلام هویتی برای آن فرستاده نمی‌شود.";
const count = (value: number) => value.toLocaleString("fa-IR");

function Entries({ entries, ended }: { entries: TestAccount[]; ended: boolean }) {
  const signedOut = useCommandHold().phase === "signed_out";
  if (signedOut) return <SheetBody><p>{SIGNED_OUT_NOTE}</p></SheetBody>;
  if (entries.length === 0) return <SheetBody><p>{ended ? "هنوز موردی پایان نیافته است." : "حساب آزمایشی جاری وجود ندارد."}</p></SheetBody>;
  return (
    <Flush>
      <div className={records.wrap}>
        <table className={records.table} role="table" aria-label={`${TITLE}، ${ended ? "پایان‌یافته" : "جاری"}`}>
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">حساب</th>
              <th role="columnheader" scope="col">وضعیت</th>
              <th role="columnheader" scope="col">زمان افزودن</th>
              <th role="columnheader" scope="col">{ended ? "زمان پایان" : "تا"}</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {entries.map((entry) => {
              const state = entryState(entry);
              return (
                <tr key={entry.id} role="row" className={records.row}>
                  <td role="cell">
                    <Link className={records.name} href={`/identity/test-accounts/${entry.id}`}>حساب <bdi dir="ltr">{shortId(entry.userAccountId)}</bdi></Link>
                    <span className={records.sub}><bdi>{entry.reason}</bdi></span>
                  </td>
                  <td role="cell"><Status tone={state.tone}>{state.text}</Status></td>
                  <td role="cell"><span className={records.phoneLabel}>زمان افزودن: </span>{formatAdminDateTime(entry.addedAt)}</td>
                  <td role="cell"><span className={records.phoneLabel}>{ended ? "زمان پایان: " : "تا: "}</span>{formatAdminDateTime(entry.endedAt ?? entry.endsAt)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Flush>
  );
}

/** Lists one account. The mark it gets cannot be taken away again, so the question comes first. */
function Add(props: { maxDays: number; onEdited: (edited: boolean) => void; onSend: () => void; onAdded: () => void; onClosed: () => void }) {
  const choices = dayChoices(props.maxDays);
  const [account, setAccount] = useState("");
  const [days, setDays] = useState(String(choices.includes(7) ? 7 : choices[0] ?? 1));
  const [reason, setReason] = useState("");
  const [problems, setProblems] = useState<ReturnType<typeof addProblems>>({});
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const question = useRef<HTMLParagraphElement>(null);
  const typed = account !== "" || reason !== "";
  const { onEdited } = props;
  useKeepsTypedText(typed);
  useEffect(() => onEdited(typed), [onEdited, typed]);
  useEffect(() => { if (asking) question.current?.focus(); }, [asking]);

  function ask() {
    const found = addProblems(account, reason);
    setProblems(found);
    setError(null);
    if (Object.keys(found).length === 0) setAsking(true);
  }
  async function send() {
    setBusy(true);
    setError(null);
    props.onSend();
    const reply = await sendAdminCommand(API, { userAccountId: account.trim(), days: Number(days), reason: reason.trim() });
    setBusy(false);
    setAsking(false);
    if (reply.kind === "ok") {
      setAccount("");
      setReason("");
      return props.onAdded();
    }
    if (reply.kind !== "refused") return setError(reply.message || null);
    setError(reply.message ?? testAccountError(reply.code, reply.status));
    if (reply.code === "TEST_ACCOUNTS_CLOSED") props.onClosed();
  }

  return (
    <div className={styles.fields}>
      <p>فقط حسابی را اضافه کنید که برای یک شخص ساختگی ساخته شده است. ایمیل آن باید از ایمیل‌های آزمایشی این سرور باشد.</p>
      <TextInput label="شناسهٔ حساب" hint="شناسهٔ ۳۶ نویسه‌ای را از صفحهٔ همان کاربر در «کاربران و شرکت‌ها» بردارید." requirement="required" ltr autoComplete="off"
        value={account} error={problems.account} disabled={asking} onChange={(event) => { setAccount(event.target.value); setProblems({}); }} />
      <SelectInput label="مدت" requirement="required" value={days} disabled={asking} onChange={(event) => setDays(event.target.value)}>
        {choices.map((choice) => <option key={choice} value={choice}>{count(choice)} روز</option>)}
      </SelectInput>
      <TextArea label="دلیل" hint="نام یا اطلاعات هیچ شخص واقعی را ننویسید." requirement="required" rows={2} maxLength={REASON_LIMIT}
        value={reason} error={problems.reason} disabled={asking} onChange={(event) => { setReason(event.target.value); setProblems({}); }} />
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      {asking ? (
        <div role="group" aria-label="افزودن حساب آزمایشی">
          <p ref={question} tabIndex={-1} className={styles.question}><strong>این حساب برای {count(Number(days))} روز آزمایشی شود؟</strong> {LASTING}</p>
          <div className={records.confirm}>
            <Button variant="ghost" disabled={busy} onClick={() => setAsking(false)}>انصراف</Button>
            <Button variant="primary" disabled={busy} aria-busy={busy} onClick={() => void send()}>آزمایشی شود</Button>
          </div>
        </div>
      ) : <div><Button variant="primary" onClick={ask}>افزودن حساب</Button></div>}
    </div>
  );
}

function Lists({ list, reload, onNotice }: { list: TestAccountList; reload: () => void; onNotice: (text: string | null) => void }) {
  const [tab, setTab] = usePageTab(TABS, "current");
  const signedOut = useCommandHold().phase === "signed_out";
  const [edited, mark] = useEditedTabs();
  const onEdited = useCallback((on: boolean) => mark("add", on), [mark]);
  const current = list.entries.filter((entry) => entry.current);
  const ended = list.entries.filter((entry) => !entry.current);
  return (
    <>
      {signedOut ? null : (
        <Strip>
          <Term label="روی این سرور">{list.open ? "باز" : "بسته"}</Term>
          <Term label="حساب جاری">{count(current.length)}</Term>
          <Term label="با تأیید آزمایشی">{count(current.filter((entry) => entry.testVerifiedAt !== null).length)}</Term>
        </Strip>
      )}
      {list.open ? null : (
        <StatusBanner tone="warning">حساب‌های آزمایشی روی این سرور بسته است. فهرست اثری ندارد و حساب تازه‌ای پذیرفته نمی‌شود. پایان دادن به حساب‌های جاری همچنان ممکن است.</StatusBanner>
      )}
      {list.entries.length >= LIST_LIMIT ? <p>فقط {count(LIST_LIMIT)} مورد تازه‌تر نشان داده شده است.</p> : null}
      <Folder>
        <Tabs
          items={[
            { id: "current", label: "جاری", count: current.length }, { id: "ended", label: "پایان‌یافته", count: ended.length },
            { id: "add", label: "افزودن حساب", edited: edited.add },
          ]}
          value={tab} onChange={setTab} label={TITLE} idBase="test-accounts"
        />
        <TabPanel idBase="test-accounts" id="current" active={tab === "current"}><Entries entries={current} ended={false} /></TabPanel>
        <TabPanel idBase="test-accounts" id="ended" active={tab === "ended"}><Entries entries={ended} ended /></TabPanel>
        <TabPanel idBase="test-accounts" id="add" active={tab === "add"}>
          <SheetBody>
            {list.open || edited.add ? (
              <Add maxDays={list.maxDays} onEdited={onEdited} onSend={() => onNotice(null)} onClosed={reload}
                onAdded={() => { onNotice("حساب به فهرست آزمایشی اضافه شد. برای شرکت در معاملهٔ آزمایشی، تأیید آزمایشی هم لازم است."); setTab("current"); reload(); }} />
            ) : <p>تا وقتی حساب‌های آزمایشی روی این سرور بسته است، حسابی اضافه نمی‌شود.</p>}
          </SheetBody>
        </TabPanel>
      </Folder>
    </>
  );
}

function TestAccounts() {
  const { data, failed, load } = useAdminRead(API, parseTestAccounts, WORDS);
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <div className={styles.stack}>
      {notice ? <StatusBanner tone="success">{notice}</StatusBanner> : null}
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

/** The accounts of invented people on Test/Stage (D-299, D-362). The service checks the authority and the server itself. */
export default function TestAccountsPage() {
  const access = useAdminAccess();
  return (
    <>
      <Head>
        <title>{`${TITLE} · همسو ادمین`}</title>
      </Head>
      <AdminShell title={TITLE} support="حساب‌های اشخاص ساختگی برای آزمون معامله در محیط آزمایشی.">
        {access.phase === "ready" && !access.isSingletonSuperAdmin ? <StatusBanner tone="error">{SUPER_ADMIN_ONLY}</StatusBanner> : null}
        {access.phase === "ready" && access.isSingletonSuperAdmin ? <TestAccounts /> : null}
      </AdminShell>
    </>
  );
}
