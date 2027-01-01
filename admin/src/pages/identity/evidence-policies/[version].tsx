import Head from "next/head";
import { useRouter } from "next/router";
import { useEffect, useRef, useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { SIGNED_OUT_NOTE } from "../../../components/RequestLists";
import { EvidenceRules } from "../../../components/identity/EvidenceRules";
import styles from "../../../components/legal/legal.module.css";
import { Button } from "../../../components/ui/Button";
import { TextArea } from "../../../components/ui/Field";
import records from "../../../components/ui/Records.module.css";
import { Beside, Sheet, SheetBody, Strip, Term, Terms } from "../../../components/ui/Sheet";
import { Status } from "../../../components/ui/Status";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { sendAdminCommand, useCommandHold, useKeepsTypedText } from "../../../lib/admin-command";
import { formatAdminDateTime } from "../../../lib/admin-date";
import {
  END_REASON_LIMIT, endReason, EVIDENCE_API, EVIDENCE_KEYS, EVIDENCE_WORDS, evidenceError, parsePolicies, parsePolicy, REFERENCE_LIMIT, STALE_CODES, versionName, versionState,
} from "../../../lib/evidence-policy-view";
import { useAdminAccess } from "../../../lib/use-admin-access";
import { useAdminRead } from "../../../lib/use-admin-read";

const TITLE = "نسخهٔ سیاست مدارک خارجی";

type Words = { title: string; note: string; field: string; hint: string; missing: string; limit: number; label: string; question: string; effect: string; confirm: string; done: string };
const APPROVE: Words = {
  title: "تأیید و اجرا", label: "تأیید این نسخه", confirm: "تأیید و اجرا شود", limit: REFERENCE_LIMIT,
  note: "با تأیید، این نسخه همان لحظه اجرا می‌شود و نسخهٔ در حال اجرای پیشین پایان می‌یابد. هیچ پرونده‌ای خودبه‌خود باز یا تأیید نمی‌شود.",
  field: "مرجع تأیید", hint: "مبنای این تأیید کجا ثبت شده است؛ مثلاً شمارهٔ نامه یا صورت‌جلسه.", missing: "مرجع تأیید را بنویسید.",
  question: "این نسخه تأیید و اجرا شود؟", effect: "از این پس بررسی‌کننده‌ها فقط مدارک همین نسخه را می‌پذیرند. آنچه پیش‌تر تأیید شده می‌ماند.", done: "نسخه تأیید شد و اکنون در حال اجراست.",
};
const RETIRE: Words = {
  title: "پایان دادن به اجرا", label: "پایان دادن به این نسخه", confirm: "پایان داده شود", limit: END_REASON_LIMIT,
  note: "اگر نسخهٔ تازه‌ای آماده است، آن را تأیید کنید؛ این نسخه خودش پایان می‌یابد. اینجا برای وقتی است که پذیرش مدارک خارجی باید متوقف شود.",
  field: "دلیل", hint: "نام یا اطلاعات هیچ شخصی را ننویسید.", missing: "دلیل را بنویسید.",
  question: "اجرای این نسخه پایان یابد؟", effect: "تا تأیید نسخهٔ دیگری، مدرک هویتی هیچ شخص یا شرکت خارجی پذیرفته نمی‌شود. آنچه پیش‌تر تأیید شده می‌ماند.", done: "اجرای این نسخه پایان یافت.",
};

type StepProps = { words: Words; danger?: boolean; send: (text: string) => Promise<string | null> };
/** One decision with its text; the question comes before it is sent. */
function Step({ words, danger, send }: StepProps) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const question = useRef<HTMLParagraphElement>(null);
  useKeepsTypedText(text !== "");
  useEffect(() => { if (asking) question.current?.focus(); }, [asking]);
  function ask() {
    setError(null);
    if (text.trim() === "") setProblem(words.missing);
    else setAsking(true);
  }
  async function confirm() {
    setBusy(true);
    const said = await send(text.trim());
    setBusy(false);
    setAsking(false);
    setError(said);
  }
  return (
    <Sheet title={words.title}>
      <SheetBody>
        <div className={styles.fields}>
          <p>{words.note}</p>
          <TextArea label={words.field} requirement="required" rows={2} maxLength={words.limit} hint={words.hint} value={text} error={problem} disabled={asking}
            onChange={(event) => { setText(event.target.value); setProblem(undefined); }} />
          {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
          {asking ? (
            <div role="group" aria-label={words.title}>
              <p ref={question} tabIndex={-1} className={styles.question}><strong>{words.question}</strong> {words.effect}</p>
              <div className={records.confirm}>
                <Button variant="ghost" disabled={busy} onClick={() => setAsking(false)}>انصراف</Button>
                <Button variant={danger ? "danger" : "primary"} disabled={busy} aria-busy={busy} onClick={() => void confirm()}>{words.confirm}</Button>
              </div>
            </div>
          ) : <div><Button variant={danger ? "secondary" : "primary"} onClick={ask}>{words.label}</Button></div>}
        </div>
      </SheetBody>
    </Sheet>
  );
}

function Version({ version }: { version: string }) {
  const { data, failed, load } = useAdminRead(`${EVIDENCE_API}/${version}`, parsePolicy, EVIDENCE_WORDS);
  // Only the newest draft can be approved, and the version itself does not say whether it is that.
  const list = useAdminRead(data?.status === "draft" ? EVIDENCE_API : null, parsePolicies, EVIDENCE_WORDS);
  const [notice, setNotice] = useState<{ tone: "success" | "warning"; text: string } | null>(null);
  const said = useRef<HTMLDivElement>(null);
  const decision = useRef<HTMLDivElement>(null);
  const signedOut = useCommandHold().phase === "signed_out";
  useEffect(() => { if (notice) said.current?.focus(); }, [notice]);
  const newest = list.data?.newest ?? null;
  const reload = () => { void load(); void list.load(); };

  const command = (name: "approve" | "retire", field: "approvalReference" | "reason", done: string) => async (text: string): Promise<string | null> => {
    setNotice(null);
    const reply = await sendAdminCommand(`${EVIDENCE_API}/${name}`, { version: Number(version), [field]: text });
    if (reply.kind === "ok") {
      setNotice({ tone: "success", text: done });
      reload();
      return null;
    }
    if (reply.kind !== "refused") return reply.message || null;
    const words = reply.message ?? evidenceError(reply.code, reply.status);
    // The form of this decision is gone after the next read, so the page itself says why.
    if (reply.code !== null && (STALE_CODES as readonly string[]).includes(reply.code)) {
      setNotice({ tone: "warning", text: words });
      reload();
      return null;
    }
    if (reply.code === "SECOND_PERSON_REQUIRED") reload();
    return words;
  };

  const state = data ? versionState(data, newest) : null;
  const current = data?.status === "draft" && newest === data.version;
  const secondPerson = Boolean(data?.isAuthor && !data.approvesAlone);
  const waits = !data || data.status !== "draft" ? null
    : list.failed && newest === null ? "معلوم نشد این تازه‌ترین نسخه است یا نه، پس فعلاً نمی‌شود آن را تأیید کرد."
      : newest === null ? null
        : !current ? `پس از این پیش‌نویس، ${versionName(newest)} تهیه شده است. این نسخه دیگر تأیید نمی‌شود.`
          : !data.mayApprove ? "تأیید این نسخه با کسی است که مجوز تأیید دارد."
            : secondPerson ? "این نسخه را خودتان تهیه کرده‌اید. تأیید آن با شخص دیگری است." : null;
  const step = !data?.mayApprove ? null
    : data.status === "approved" ? <Step key="retire" words={RETIRE} danger send={command("retire", "reason", RETIRE.done)} />
      : current && !secondPerson ? <Step key="approve" words={APPROVE} send={command("approve", "approvalReference", APPROVE.done)} /> : null;
  return (
    <div className={styles.stack}>
      {notice ? <div ref={said} tabIndex={-1} className={styles.question}><StatusBanner tone={notice.tone}>{notice.text}</StatusBanner></div> : null}
      {failed || (list.failed && newest === null) ? (
        <>
          <StatusBanner tone="error">{failed ?? list.failed}{data ? " آنچه می‌بینید شاید تازه نباشد." : ""}</StatusBanner>
          <div><Button variant="secondary" onClick={reload}>خواندن دوباره</Button></div>
        </>
      ) : null}
      {!data && !failed ? <p role="status">در حال بارگذاری…</p> : null}
      {data && state ? (
        <>
          {signedOut ? null : (
            <Strip>
              <Term label="نسخه">{versionName(data.version)}</Term>
              <Term label="وضعیت"><span data-evidence-state={state.name}><Status tone={state.tone}>{state.text}</Status></span></Term>
              <Term label="تعداد قاعده">{data.ruleCount.toLocaleString("fa-IR")}</Term>
              <Term label="اجرا از">{data.effectiveFrom ? formatAdminDateTime(data.effectiveFrom) : null}</Term>
              <Term label="اجرا تا">{data.effectiveUntil ? formatAdminDateTime(data.effectiveUntil) : null}</Term>
            </Strip>
          )}
          {waits && !signedOut ? <StatusBanner tone="info">{waits}</StatusBanner> : null}
          <Beside jump={step ? { label: "رفتن به تصمیم", to: decision } : null} aside={step ? <div ref={decision} tabIndex={-1} className={styles.question}>{step}</div> : null}>
            {signedOut ? <p>{SIGNED_OUT_NOTE}</p> : (
              <div className={styles.stack}>
                <Sheet title="مدارکی که این نسخه می‌پذیرد"><SheetBody><EvidenceRules rules={data.rules} label="قاعده‌های این نسخه" /></SheetBody></Sheet>
                <Sheet title="تهیه و تصمیم‌ها">
                  <SheetBody>
                    <Terms>
                      <Term label="زمان تهیه">{formatAdminDateTime(data.preparedAt)}</Term>
                      <Term label="تهیه‌کننده" code>{data.preparedBy}</Term>
                      <Term label="شرح تغییر" wide>{data.changeNote ? <bdi className={styles.written}>{data.changeNote}</bdi> : null}</Term>
                      <Term label="تأییدکننده" code>{data.approvedBy}</Term>
                      <Term label="شیوهٔ تأیید">{data.soleApproval === null ? null : data.soleApproval ? "تهیه و تأیید با یک نفر" : "تأیید با نفر دوم"}</Term>
                      <Term label="مرجع تأیید" wide>{data.approvalReference ? <bdi className={styles.written}>{data.approvalReference}</bdi> : null}</Term>
                      <Term label="پایان‌دهنده" code>{data.retiredBy}</Term>
                      <Term label="دلیل پایان" wide>{data.retireReason ? <bdi className={styles.written}>{endReason(data.retireReason)}</bdi> : null}</Term>
                    </Terms>
                  </SheetBody>
                </Sheet>
              </div>
            )}
          </Beside>
        </>
      ) : null}
    </div>
  );
}

/** One version of the evidence policy for foreign persons and companies: its rules, its history and the decision on it. */
export default function EvidencePolicyPage() {
  const router = useRouter();
  const access = useAdminAccess();
  const mayRead = access.phase === "ready" && EVIDENCE_KEYS.some((key) => access.permissions.includes(key));
  const version = typeof router.query.version === "string" ? router.query.version : null;
  const known = version !== null && /^[1-9]\d{0,5}$/.test(version);
  return (
    <>
      <Head>
        <title>{`${TITLE} · همسو ادمین`}</title>
      </Head>
      <AdminShell title={TITLE}>
        {access.phase === "ready" && !mayRead ? <StatusBanner tone="error">{EVIDENCE_WORDS.forbidden}</StatusBanner> : null}
        {mayRead && version !== null && !known ? <StatusBanner tone="error">{EVIDENCE_WORDS.missing}</StatusBanner> : null}
        {mayRead && version !== null && known ? <Version key={version} version={version} /> : null}
      </AdminShell>
    </>
  );
}
