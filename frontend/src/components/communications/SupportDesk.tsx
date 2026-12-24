/**
 * Customer support (M10) presentation: own tickets, a new ticket, and the asynchronous
 * conversation. No attachment control: uploads are closed until their policy is approved.
 */
import { useState, type FormEvent } from "react";
import { useTranslation } from "next-i18next/pages";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { formatMoment, type ViewState } from "./shared";
import styles from "./comms.module.css";

export type TicketStatus = "new" | "in_progress" | "waiting_for_customer" | "resolved" | "closed";
export type SupportTicket = {
  id: string; reference: string; subject: string; status: TicketStatus; updatedAt: string;
  messages: { seq: number; from: "customer" | "operator"; body: string; createdAt: string }[];
};
const TONE: Record<TicketStatus, "plain" | "warn" | "good"> = { new: "plain", in_progress: "plain", waiting_for_customer: "warn", resolved: "good", closed: "plain" };

export function SupportDesk({ tickets, state, readOnly, onCreate, onReply, onRetry }: {
  tickets: SupportTicket[]; state: ViewState; readOnly: boolean;
  onCreate: (subject: string, body: string) => void; onReply: (ticketId: string, body: string) => void; onRetry: () => void;
}) {
  const { t, i18n } = useTranslation("communications");
  const [view, setView] = useState<{ kind: "list" } | { kind: "new" } | { kind: "ticket"; id: string }>({ kind: "list" });
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const ticket = view.kind === "ticket" ? tickets.find((x) => x.id === view.id) : undefined;
  const go = (next: typeof view) => { setSubject(""); setBody(""); setSubmitted(false); setView(next); };
  const status = (s: TicketStatus) => <span className={styles.tag} data-tone={TONE[s]}>{t(`support.status.${s}`)}</span>;

  function create(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (!subject.trim() || !body.trim()) return;
    onCreate(subject.trim(), body.trim());
    go({ kind: "list" });
  }

  function reply(event: FormEvent) {
    event.preventDefault();
    if (!ticket || !body.trim()) return;
    onReply(ticket.id, body.trim());
    setBody("");
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1>{view.kind === "new" ? t("support.newTitle") : ticket ? ticket.subject : t("support.title")}</h1>
        {view.kind === "list" ? (
          readOnly ? null : <Button onClick={() => go({ kind: "new" })}>{t("support.newAction")}</Button>
        ) : (
          <Button variant="tertiary" onClick={() => go({ kind: "list" })}>{t("support.back")}</Button>
        )}
      </header>
      {state === "loading" ? <p className={styles.muted} role="status">{t("loading")}</p> : null}
      {state === "error" ? (
        <Alert tone="error" title={t("errorTitle")}><p>{t("errorBody")}</p><Button variant="tertiary" onClick={onRetry}>{t("retry")}</Button></Alert>
      ) : null}

      {state === "ready" && view.kind === "list" ? (
        tickets.length ? (
          <ul className={styles.list}>
            {tickets.map((x) => (
              <li key={x.id}>
                <button type="button" className={styles.item} onClick={() => go({ kind: "ticket", id: x.id })}>
                  <span className={styles.copy}>
                    <span className={styles.title}>{x.subject}</span>
                    <span className={styles.meta}><bdi dir="ltr">{x.reference}</bdi> · {formatMoment(x.updatedAt, i18n.language)}</span>
                  </span>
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
        <form className={`${styles.card} ${styles.form}`} onSubmit={create} noValidate>
          <label className={styles.field}>{t("support.subject")}
            <input value={subject} maxLength={200} required aria-invalid={submitted && !subject.trim()} onChange={(e) => setSubject(e.target.value)} />
          </label>
          <label className={styles.field}>{t("support.message")}
            <textarea value={body} rows={6} maxLength={4000} required aria-invalid={submitted && !body.trim()} onChange={(e) => setBody(e.target.value)} />
          </label>
          {submitted && (!subject.trim() || !body.trim()) ? <p className={styles.error} role="alert">{t("support.required")}</p> : null}
          <p className={styles.muted}>{t("support.async")}</p>
          <div className={styles.actions}><Button type="submit">{t("support.send")}</Button></div>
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
          {ticket.status === "resolved" || ticket.status === "closed" ? (
            <p className={`${styles.card} ${styles.muted}`}>{t("support.closedNote")}</p>
          ) : readOnly ? null : (
            <form className={styles.form} onSubmit={reply}>
              <label className={styles.field}>{t("support.reply")}
                <textarea value={body} rows={4} maxLength={4000} onChange={(e) => setBody(e.target.value)} />
              </label>
              <div className={styles.actions}><Button type="submit" disabled={!body.trim()}>{t("support.send")}</Button></div>
            </form>
          )}
        </>
      ) : null}
    </div>
  );
}
