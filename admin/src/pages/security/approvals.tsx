import Head from "next/head";
import { useCallback, useEffect, useRef, useState } from "react";
import { AdminShell } from "../../components/AdminShell";
import { Button } from "../../components/ui/Button";
import { TextArea } from "../../components/ui/Field";
import { Entries, Fact, Facts, Openable, RecordSection, Settings } from "../../components/ui/Record";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { readUnauthenticated, refreshHeldPage, sendAdminCommand, useCommandHold, useHoldRefresh, useKeepsTypedText } from "../../lib/admin-command";
import { formatAdminDateTime } from "../../lib/admin-date";
import {
  APPROVAL_PROCESS_LABELS, APPROVAL_PROCESS_SCOPES, APPROVERS_EFFECTS, APPROVERS_LABELS, REASON_LIMIT, WAITING_NOTE,
  approvalModeError, otherChoice, parseApprovalModes, reasonProblem, type ApprovalMode,
} from "../../lib/approval-mode-view";
import { useAdminAccess } from "../../lib/use-admin-access";
import records from "../../components/ui/Records.module.css";

const TITLE = "تعداد تأییدکنندگان";
const API = "/api/identity/kyc/approval-mode";

/** One process: what counts now, the change with its reason, and who changed it before. */
function Mode(props: { mode: ApprovalMode; onChanged: (text: string) => void; onSend: () => void; onStale: () => void }) {
  const { mode } = props;
  const next = otherChoice(mode.approvers);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const question = useRef<HTMLParagraphElement>(null);
  useKeepsTypedText(reason !== "");
  useEffect(() => {
    if (asking) question.current?.focus();
  }, [asking]);
  // The question was about the value on the screen; after another change it is asked again.
  useEffect(() => setAsking(false), [mode.approvers]);

  async function send() {
    setBusy(true);
    setError(null);
    props.onSend();
    const reply = await sendAdminCommand(API, { process: mode.process, approvers: next, reason: reason.trim() });
    setBusy(false);
    setAsking(false);
    if (reply.kind === "ok") {
      setReason("");
      return props.onChanged(`ثبت شد. ${APPROVERS_EFFECTS[next]}`);
    }
    if (reply.kind !== "refused") return setError(reply.message || null);
    setError(reply.message ?? approvalModeError(reply.code, reply.status));
    if (reply.code === "APPROVAL_MODE_UNCHANGED") props.onStale();
  }

  const name = APPROVAL_PROCESS_LABELS[mode.process];
  const last = mode.history[0];
  return (
    <RecordSection title={name ?? `فرایند ${mode.process}`} note={APPROVAL_PROCESS_SCOPES[mode.process]}>
      <Facts>
        <Fact label="اکنون"><strong data-approvers={mode.approvers}>{APPROVERS_LABELS[mode.approvers]}</strong></Fact>
        <Fact label="آخرین تغییر">{mode.isDefault || !last ? "ثبت نشده؛ مقدار پیش‌فرض" : formatAdminDateTime(last.changedAt)}</Fact>
      </Facts>
      <p>{APPROVERS_EFFECTS[mode.approvers]}</p>
      {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
      <TextArea
        label="دلیل تغییر"
        requirement="required"
        rows={2}
        maxLength={REASON_LIMIT}
        value={reason}
        error={problem}
        disabled={asking}
        onChange={(event) => { setReason(event.target.value); setProblem(null); }}
      />
      {asking ? (
        <div role="group" aria-label={`تغییر ${name ?? mode.process}`}>
          <p ref={question} tabIndex={-1}><strong>به «{APPROVERS_LABELS[next]}» تغییر کند؟</strong> {APPROVERS_EFFECTS[next]} {WAITING_NOTE}</p>
          <div className={records.confirm}>
            <Button variant="ghost" disabled={busy} onClick={() => setAsking(false)}>انصراف</Button>
            <Button variant="primary" disabled={busy} aria-busy={busy} onClick={() => void send()}>تغییر داده شود</Button>
          </div>
        </div>
      ) : (
        <div>
          <Button variant="secondary" onClick={() => { const found = reasonProblem(reason); setProblem(found); if (!found) setAsking(true); }}>
            تغییر به «{APPROVERS_LABELS[next]}»
          </Button>
        </div>
      )}
      {mode.history.length > 0 ? (
        <Openable name={`سابقهٔ تغییرها (${mode.history.length.toLocaleString("fa-IR")})`}>
          <Entries
            empty=""
            items={mode.history.map((change) => ({
              key: `${change.changedAt} ${change.changedBy}`,
              name: <><strong>{APPROVERS_LABELS[change.approvers]}</strong>: <bdi>{change.reason}</bdi></>,
              state: <>{formatAdminDateTime(change.changedAt)}، <bdi dir="ltr" title={change.changedBy}>{change.changedBy.slice(0, 8)}</bdi></>,
            }))}
          />
        </Openable>
      ) : null}
    </RecordSection>
  );
}

/** The Super Admin sets whether a final approval takes one or two people (D-352). The service checks the authority itself. */
function Modes() {
  const [modes, setModes] = useState<ApprovalMode[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const hold = useCommandHold();
  const latest = useRef(0);
  const load = useCallback(async (): Promise<boolean> => {
    const read = ++latest.current;
    const res = await fetch(API, { cache: "no-store" }).catch(() => null);
    const body: unknown = await res?.json().catch(() => null);
    if (read !== latest.current) return false;
    if (res?.status === 401) {
      readUnauthenticated();
      return false;
    }
    const next = res?.ok ? parseApprovalModes(body) : null;
    if (next) setModes(next);
    else if (res?.status === 403) setModes(null);
    setFailed(next ? null : res?.status === 403 ? "این بخش فقط برای مدیر ارشد است." : "وضعیت تازه خوانده نشد.");
    return next !== null;
  }, []);
  useHoldRefresh(load);
  useEffect(() => {
    void load();
    return () => { latest.current += 1; };
  }, [load]);

  return (
    <Settings>
      {done ? <StatusBanner tone="success">{done}</StatusBanner> : null}
      {failed ? (
        <>
          <StatusBanner tone="error">{failed}{modes ? " آنچه می‌بینید از خواندن قبلی است." : ""}</StatusBanner>
          <div><Button variant="secondary" onClick={() => void (hold.phase === "none" ? load() : refreshHeldPage())}>خواندن دوباره</Button></div>
        </>
      ) : null}
      {!modes && !failed ? <p role="status">در حال بارگذاری…</p> : null}
      {modes?.length === 0 ? <p>فرایندی برای تنظیم وجود ندارد.</p> : null}
      {modes?.map((mode) => (
        <Mode key={mode.process} mode={mode} onSend={() => setDone(null)} onChanged={(text) => { setDone(text); void load(); }} onStale={() => { setDone(null); void load(); }} />
      ))}
    </Settings>
  );
}

export default function ApprovalsPage() {
  const access = useAdminAccess();
  return (
    <>
      <Head>
        <title>{`${TITLE} · همسو ادمین`}</title>
      </Head>
      <AdminShell title={TITLE} support="تعیین می‌کنید هر تأیید نهایی یک نفر می‌خواهد یا دو نفر.">
        {access.phase === "ready" && !access.isSingletonSuperAdmin ? <StatusBanner tone="error">این بخش فقط برای مدیر ارشد است.</StatusBanner> : null}
        {access.phase === "ready" && access.isSingletonSuperAdmin ? <Modes /> : null}
      </AdminShell>
    </>
  );
}
