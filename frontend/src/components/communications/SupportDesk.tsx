/**
 * Customer support (M10) presentation: own tickets, a new ticket, and the asynchronous
 * conversation. Files can be added only where `onAttach` is given; uploads are not activated,
 * so the product passes none. The service checks every limit again.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "next-i18next/pages";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { FileField, fileFieldLabels } from "@/components/ui/FileField";
import { TextField } from "@/components/ui/TextField";
import { formatMoment, type ViewState } from "./shared";
import styles from "./comms.module.css";

export type TicketStatus = "new" | "in_progress" | "waiting_for_customer" | "resolved" | "closed";
export type SupportTicket = {
  id: string; reference: string; subject: string; status: TicketStatus; updatedAt: string;
  unread?: number; canReopen?: boolean;
  files?: { name: string; state: "clean" | "scanning" | "rescan" | "rejected" }[];
  messages: { seq: number; from: "customer" | "operator"; body: string; createdAt: string }[];
};
export const MAX_FILE_BYTES = 5_242_880;
export const MAX_FILES = 5;
export type AttachError = "type" | "size" | "count" | "busy" | "failed";
const FILE_TONE = { clean: "good", scanning: "plain", rescan: "warn", rejected: "warn" } as const;

const TONE: Record<TicketStatus, "plain" | "warn" | "good"> = { new: "plain", in_progress: "plain", waiting_for_customer: "warn", resolved: "good", closed: "plain" };

export function SupportDesk({ tickets, state, readOnly, onCreate, onReply, onReopen, onOpen, onAttach, onRetry }: {
  tickets: SupportTicket[]; state: ViewState; readOnly: boolean;
  onCreate: (subject: string, body: string) => Promise<unknown>; onReply: (ticketId: string, body: string) => Promise<unknown>; onRetry: () => void;
  onReopen: (ticketId: string, reason: string) => Promise<unknown>; onOpen?: (ticketId: string) => void;
  onAttach?: (ticketId: string, file: File) => Promise<AttachError | null>;
}) {
  const { t, i18n } = useTranslation(["communications", "common"]);
  const [view, setView] = useState<{ kind: "list" } | { kind: "new" } | { kind: "ticket"; id: string }>({ kind: "list" });
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [attachError, setAttachError] = useState<AttachError | null>(null);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendFailed, setSendFailed] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const back = useRef<HTMLSpanElement>(null);
  const viewKey = view.kind === "ticket" ? view.id : view.kind;
  const shownView = useRef(viewKey);
  // A new view takes focus to its heading; the first render does not move it.
  useEffect(() => {
    if (shownView.current !== viewKey) heading.current?.focus();
    shownView.current = viewKey;
  }, [viewKey]);
  const ticket = view.kind === "ticket" ? tickets.find((x) => x.id === view.id) : undefined;
  const go = (next: typeof view) => { setSubject(""); setBody(""); setSubmitted(false); setLeaving(false); setSendFailed(false); setAttachError(null); setView(next); };
  const status = (s: TicketStatus) => <span className={styles.tag} data-tone={TONE[s]}>{t(`support.status.${s}`)}</span>;

  // The typed text stays until the command succeeds, and a second submit waits for the first.
  async function send(command: () => Promise<unknown>, done: () => void) {
    if (sending) return;
    setSending(true);
    setSendFailed(false);
    try {
      await command();
      done();
    } catch {
      setSendFailed(true);
    } finally {
      setSending(false);
    }
  }

  function create(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (!subject.trim() || !body.trim()) {
      form.current?.querySelector<HTMLElement>(subject.trim() ? "textarea" : "input")?.focus();
      return;
    }
    void send(() => onCreate(subject.trim(), body.trim()), () => go({ kind: "list" }));
  }

  function reply(event: FormEvent) {
    event.preventDefault();
    if (!ticket || !body.trim()) return;
    void send(() => onReply(ticket.id, body.trim()), () => setBody(""));
  }

  function reopen(event: FormEvent) {
    event.preventDefault();
    if (!ticket || !body.trim()) return;
    void send(() => onReopen(ticket.id, body.trim()), () => setBody(""));
  }

  async function attach(file: File | null) {
    if (!ticket || !file || !onAttach) return;
    setAttachError(null);
    setUploading(true);
    setAttachError(await onAttach(ticket.id, file).catch(() => "failed" as const));
    setUploading(false);
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h2 ref={heading} tabIndex={-1}>{view.kind === "new" ? t("support.newTitle") : ticket ? ticket.subject : t("support.title")}</h2>
        {view.kind === "list" ? (
          readOnly ? null : <Button onClick={() => go({ kind: "new" })}>{t("support.newAction")}</Button>
        ) : (
          <span ref={back}><Button variant="tertiary" disabled={sending} onClick={() => (subject.trim() || body.trim() ? setLeaving(true) : go({ kind: "list" }))}>{t("support.back")}</Button></span>
        )}
      </header>
      {leaving ? (
        <Alert tone="warning" title={t("support.discardTitle")}>
          <p>{t("support.discardBody")}</p>
          <div className={styles.actions}>
            <Button variant="secondary" autoFocus onClick={() => { setLeaving(false); back.current?.querySelector("button")?.focus(); }}>{t("support.keep")}</Button>
            <Button variant="tertiary" onClick={() => go({ kind: "list" })}>{t("support.discard")}</Button>
          </div>
        </Alert>
      ) : null}
      {state === "loading" ? <p className={styles.muted} role="status">{t("loading")}</p> : null}
      {state === "error" ? (
        <Alert tone="error" title={t("errorTitle")}><p>{t("errorBody")}</p><Button variant="tertiary" onClick={onRetry}>{t("retry")}</Button></Alert>
      ) : null}

      {sending ? <p className={styles.muted} role="status">{t("support.sending")}</p> : null}
      {sendFailed ? <p className={styles.error} role="alert">{t("support.sendFailed")}</p> : null}
      {state === "ready" && view.kind === "list" ? (
        tickets.length ? (
          <ul className={styles.list}>
            {tickets.map((x) => (
              <li key={x.id}>
                <button type="button" className={styles.item} onClick={() => { go({ kind: "ticket", id: x.id }); onOpen?.(x.id); }}>
                  <span className={styles.copy}>
                    <span className={styles.title}>{x.subject}</span>
                    <span className={styles.meta}><bdi dir="ltr">{x.reference}</bdi> · {formatMoment(x.updatedAt, i18n.language)}</span>
                  </span>
                  {x.unread ? <span className={styles.tag} data-tone="warn">{t("support.unread", { count: x.unread })}</span> : null}
                  {status(x.status)}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className={`${styles.card} ${styles.muted}`}>{t("support.empty")}</p>
        )
      ) : null}

      {state === "ready" && view.kind === "new" ? (
        <form ref={form} className={`${styles.card} ${styles.form}`} onSubmit={create} noValidate>
          <TextField id="support-subject" label={t("support.subject")} value={subject} readOnly={sending} maxLength={200} required
            error={submitted && !subject.trim() ? t("support.subjectRequired") : undefined} onChange={(e) => setSubject(e.target.value)} />
          <label className={styles.field}>{t("support.message")}
            <textarea value={body} readOnly={sending} rows={6} maxLength={4000} required aria-invalid={submitted && !body.trim()}
              aria-describedby={submitted && !body.trim() ? "support-body-error support-new-secrets" : "support-new-secrets"} onChange={(e) => setBody(e.target.value)} />
          </label>
          {submitted && !body.trim() ? <p id="support-body-error" className={styles.error} role="alert">{t("support.messageRequired")}</p> : null}
          <p className={styles.muted}>{t("support.async")}</p>
          <p id="support-new-secrets" className={styles.muted}>{t("support.noSecrets")}</p>
          <div className={styles.actions}><Button type="submit" disabled={sending}>{t("support.send")}</Button></div>
        </form>
      ) : null}

      {state === "ready" && ticket ? (
        <>
          <p className={styles.muted}><bdi dir="ltr">{ticket.reference}</bdi> {status(ticket.status)}</p>
          <ol className={styles.thread} aria-label={t("support.conversation")}>
            {ticket.messages.map((m) => (
              <li key={m.seq} className={styles.message} data-own={m.from === "customer"}>
                <span className={styles.meta}>{t(m.from === "customer" ? "support.you" : "support.team")} · {formatMoment(m.createdAt, i18n.language)}</span>
                <p dir="auto">{m.body}</p>
              </li>
            ))}
          </ol>
          <section className={`${styles.card} ${styles.form}`} aria-label={t("support.files.title")}>
            <h2 className={styles.subtitle}>{t("support.files.title")}</h2>
            {ticket.files?.length ? (
              <ul className={styles.files}>
                {ticket.files.map((f, i) => (
                  <li key={`${f.name}-${i}`}><bdi>{f.name}</bdi> <span className={styles.tag} data-tone={FILE_TONE[f.state]}>{t(`support.files.state.${f.state}`)}</span></li>
                ))}
              </ul>
            ) : null}
            {onAttach ? (
              <>
                <FileField id="support-file" label={t("support.files.add")} labels={fileFieldLabels(t)} file={null}
                  accept=".pdf,.jpg,.jpeg,.png" disabled={uploading || readOnly} onChange={(file) => void attach(file)} />
                <p className={styles.muted}>{t("support.files.limits")}</p>
                {uploading ? <p className={styles.muted} role="status">{t("support.files.uploading")}</p> : null}
                {attachError ? <p className={styles.error} role="alert">{t(`support.files.error.${attachError}`)}</p> : null}
              </>
            ) : <p className={styles.muted}>{t("support.files.disabled")}</p>}
          </section>
          {ticket.status === "resolved" || ticket.status === "closed" ? (
            ticket.canReopen && !readOnly ? (
              <form className={`${styles.card} ${styles.form}`} onSubmit={reopen}>
                <label className={styles.field}>{t("support.reopenReason")}
                  <textarea value={body} aria-describedby="support-reopen-secrets" readOnly={sending} rows={3} maxLength={500} onChange={(e) => setBody(e.target.value)} />
                </label>
                <p className={styles.muted}>{t("support.reopenHint")}</p>
                <p id="support-reopen-secrets" className={styles.muted}>{t("support.noSecrets")}</p>
                <div className={styles.actions}><Button type="submit" disabled={sending || !body.trim()}>{t("support.reopen")}</Button></div>
              </form>
            ) : (
              <div className={`${styles.card} ${styles.form}`}>
                <p className={styles.muted}>{t("support.closedNote")}</p>
                {readOnly ? null : <div className={styles.actions}><Button variant="secondary" onClick={() => go({ kind: "new" })}>{t("support.newAction")}</Button></div>}
              </div>
            )
          ) : readOnly ? null : (
            <form className={styles.form} onSubmit={reply}>
              <label className={styles.field}>{t("support.reply")}
                <textarea value={body} aria-describedby="support-reply-secrets" readOnly={sending} rows={4} maxLength={4000} onChange={(e) => setBody(e.target.value)} />
              </label>
              <p id="support-reply-secrets" className={styles.muted}>{t("support.noSecrets")}</p>
              <div className={styles.actions}><Button type="submit" disabled={sending || !body.trim()}>{t("support.send")}</Button></div>
            </form>
          )}
        </>
      ) : null}
    </div>
  );
}
