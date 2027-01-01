import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import { useEffect, useRef, useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { SIGNED_OUT_NOTE, SUPER_ADMIN_ONLY } from "../../../components/RequestLists";
import styles from "../../../components/legal/legal.module.css";
import { Button } from "../../../components/ui/Button";
import { TextArea } from "../../../components/ui/Field";
import records from "../../../components/ui/Records.module.css";
import { Beside, Sheet, SheetBody, Strip, Term, Terms } from "../../../components/ui/Sheet";
import { Status } from "../../../components/ui/Status";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { useCommandHold, useKeepsTypedText } from "../../../lib/admin-command";
import { formatAdminDateTime } from "../../../lib/admin-date";
import { entryState, parseTestAccounts, reasonProblem, REASON_LIMIT, shortId, STALE_CODES, testAccountError, type TestAccount } from "../../../lib/test-account-view";
import { useAdminAccess } from "../../../lib/use-admin-access";
import { useAdminRead } from "../../../lib/use-admin-read";
import { useRequestStep, type RequestStep } from "../../../lib/use-request-step";

const TITLE = "حساب آزمایشی";
const API = "/api/identity/test-accounts";
const WORDS = { forbidden: SUPER_ADMIN_ONLY, missing: "فهرست پیدا نشد." };

type Words = { title: string; note: string; label: string; question: string; effect: string; confirm: string; done: string };
const VERIFY: Words = {
  title: "تأیید آزمایشی", label: "ثبت تأیید آزمایشی", confirm: "تأیید آزمایشی ثبت شود",
  note: "با این تأیید، حساب می‌تواند در معاملهٔ آزمایشی شرکت کند. هیچ استعلامی فرستاده نمی‌شود و وضعیت احراز هویت واقعی عوض نمی‌شود. برای حساب شرکت پذیرفته نمی‌شود.",
  question: "تأیید آزمایشی این حساب ثبت شود؟", effect: "این تأیید با پایان مدت حساب از اثر می‌افتد.", done: "تأیید آزمایشی ثبت شد.",
};
const END: Words = {
  title: "پایان دادن", label: "پایان دادن به این مورد", confirm: "پایان داده شود",
  note: "حساب همان لحظه از معاملهٔ آزمایشی کنار گذاشته می‌شود. نشان «حساب آزمایشی» روی آن می‌ماند.",
  question: "به این مورد پایان داده شود؟", effect: "برای استفادهٔ دوباره باید حساب را از نو اضافه کنید.", done: "به این مورد پایان داده شد.",
};

/** One step with its reason; the question comes before it is sent. */
function Step({ name, words, primary, ...props }: RequestStep & { name: "verify" | "end"; words: Words; primary?: boolean }) {
  const { busy, error, send } = useRequestStep(props);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | undefined>();
  const [asking, setAsking] = useState(false);
  const question = useRef<HTMLParagraphElement>(null);
  useKeepsTypedText(reason !== "");
  useEffect(() => { if (asking) question.current?.focus(); }, [asking]);

  function ask() {
    const found = reasonProblem(reason);
    setProblem(found);
    if (!found) setAsking(true);
  }
  return (
    <Sheet title={words.title}>
      <SheetBody>
        <p>{words.note}</p>
        <TextArea label="دلیل" requirement="required" rows={2} maxLength={REASON_LIMIT} value={reason} error={problem} disabled={asking}
          onChange={(event) => { setReason(event.target.value); setProblem(undefined); }} />
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        {asking ? (
          <div role="group" aria-label={words.title}>
            <p ref={question} tabIndex={-1} className={styles.question}><strong>{words.question}</strong> {words.effect}</p>
            <div className={records.confirm}>
              <Button variant="ghost" disabled={busy} onClick={() => setAsking(false)}>انصراف</Button>
              <Button variant={primary ? "primary" : "danger"} disabled={busy} aria-busy={busy}
                onClick={() => void send(name, { reason: reason.trim() }, words.done).then(() => setAsking(false))}>{words.confirm}</Button>
            </div>
          </div>
        ) : <div><Button variant={primary ? "primary" : "secondary"} onClick={ask}>{words.label}</Button></div>}
      </SheetBody>
    </Sheet>
  );
}

function Written({ title, by, at, why }: { title: string; by: string; at: string; why: string | null }) {
  return (
    <Sheet title={title}>
      <SheetBody>
        <Terms>
          <Term label="زمان">{formatAdminDateTime(at)}</Term>
          <Term label="اپراتور" code>{by}</Term>
          <Term label="دلیل" wide>{why ? <bdi className={styles.written}>{why}</bdi> : null}</Term>
        </Terms>
      </SheetBody>
    </Sheet>
  );
}

function Entry({ id }: { id: string }) {
  const { data, failed, load } = useAdminRead(API, parseTestAccounts, WORDS);
  const [notice, setNotice] = useState<{ tone: "success" | "warning"; text: string } | null>(null);
  const entry: TestAccount | null = data?.entries.find((item) => item.id === id) ?? null;
  const signedOut = useCommandHold().phase === "signed_out";
  const step: RequestStep = {
    url: `${API}/${encodeURIComponent(id)}`, staleCode: STALE_CODES, errorOf: testAccountError,
    onSend: () => setNotice(null),
    onDone: (text) => { setNotice({ tone: "success", text }); void load(); },
    onStale: (code) => { setNotice({ tone: "warning", text: testAccountError(code, 409) }); void load(); },
  };
  const state = entry ? entryState(entry) : null;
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
      {data && !entry ? <p>این مورد در فهرست نیست. فهرست فقط موردهای تازه‌تر را دارد.</p> : null}
      {data && entry && state ? (
        <>
          {signedOut ? null : (
            <Strip>
              <Term label="وضعیت"><span data-test-account={entry.endedAt ? "ended" : !entry.current ? "expired" : entry.testVerifiedAt ? "verified" : "listed"}><Status tone={state.tone}>{state.text}</Status></span></Term>
              <Term label="حساب"><Link href={`/identity/parties/users/${entry.userAccountId}`}><bdi dir="ltr">{shortId(entry.userAccountId)}</bdi></Link></Term>
              <Term label="زمان افزودن">{formatAdminDateTime(entry.addedAt)}</Term>
              <Term label={entry.current ? "تا" : "زمان پایان"}>{formatAdminDateTime(entry.endedAt ?? entry.endsAt)}</Term>
            </Strip>
          )}
          {entry.current && !data.open ? <StatusBanner tone="warning">حساب‌های آزمایشی روی این سرور بسته است. این مورد اکنون اثری ندارد و تأیید آزمایشی پذیرفته نمی‌شود.</StatusBanner> : null}
          <Beside aside={entry.current ? (
            <div className={styles.stack}>
              {data.open && entry.testVerifiedAt === null ? <Step key="verify" {...step} name="verify" words={VERIFY} primary /> : null}
              <Step key="end" {...step} name="end" words={END} />
            </div>
          ) : null}>
            <div className={styles.stack}>
              {signedOut ? <p>{SIGNED_OUT_NOTE}</p> : (
                <>
                  <Written title="افزودن به فهرست" by={entry.addedBy} at={entry.addedAt} why={entry.reason} />
                  {entry.testVerifiedAt !== null && entry.testVerifiedBy !== null ? <Written title="تأیید آزمایشی" by={entry.testVerifiedBy} at={entry.testVerifiedAt} why={entry.testVerifyReason} /> : null}
                  {entry.endedAt !== null && entry.endedBy !== null ? <Written title="پایان" by={entry.endedBy} at={entry.endedAt} why={entry.endReason} /> : null}
                </>
              )}
            </div>
          </Beside>
        </>
      ) : null}
    </div>
  );
}

/** One entry of the list of test accounts: who listed it and why, its test verification and its end (D-362). */
export default function TestAccountPage() {
  const router = useRouter();
  const access = useAdminAccess();
  const id = typeof router.query.id === "string" ? router.query.id : null;
  return (
    <>
      <Head>
        <title>{`${TITLE} · همسو ادمین`}</title>
      </Head>
      <AdminShell title={TITLE}>
        {access.phase === "ready" && !access.isSingletonSuperAdmin ? <StatusBanner tone="error">{SUPER_ADMIN_ONLY}</StatusBanner> : null}
        {access.phase === "ready" && access.isSingletonSuperAdmin && id ? <Entry key={id} id={id} /> : null}
      </AdminShell>
    </>
  );
}
