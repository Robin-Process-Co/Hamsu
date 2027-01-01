import Link from "next/link";
import { useRouter } from "next/router";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { useTranslation } from "next-i18next/pages";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { OtpField } from "@/components/ui/OtpField";
import { OTP_DIGIT_COUNT } from "@/lib/auth/password";
import { useSessionMe } from "@/lib/auth/useSessionMe";
import { isMarketApiError, marketApi } from "@/lib/market/api";
import { canConfirm, endsRequest, isWaiting, nextCodeAt, noteVariant, outcomeUnknown, setKey, stateOfRow } from "@/lib/market/confirmation";
import { formatInteger } from "@/lib/market/decimal";
import { formatInstant, serverOffsetMs } from "@/lib/market/time";
import type {
  Allocation, AllocationConfirmation, AllocationList, CompetitionState, ConfirmationCode, ConfirmationState, ResultConfirmation,
} from "@/lib/market/types";
import { useLoad, type LoadState } from "@/lib/market/useLoad";
import { Counterparty } from "./Counterparty";
import { Amount, EmptyBlock, ErrorBlock, ErrorText, Instant, LoadingBlock, Term, TimeLeft } from "./MarketParts";
import styles from "./market.module.css";

const REFRESH_MS = 30_000;
/** A longer wait is told as a time of day, not as a count of seconds. */
const COUNTED_WAIT_S = 120;

type Read<T> = { value: T; offsetMs: number };

/** One confirmation read with the server clock at its arrival, repeated while the other side may still act. */
function useConfirmation<T extends { serverTime: string }>(load: (() => Promise<T>) | null, deps: unknown[], waiting: (value: T) => boolean): LoadState<Read<T>> {
  const state = useLoad<Read<T>>(load && (async () => {
    const value = await load();
    return { value, offsetMs: serverOffsetMs(value.serverTime, Date.now()) };
  }), deps);
  const { data, reload } = state;
  const repeat = data !== null && waiting(data.value);
  useEffect(() => {
    if (!repeat) return;
    const id = window.setInterval(() => void reload(), REFRESH_MS);
    return () => window.clearInterval(id);
  }, [repeat, reload]);
  return state;
}

type Message = { tone: "error" | "warning" | "success"; text: string };
type CodeRequest = { id: string; set?: { setId: string; setVersion: number } };
type SentCode = ConfirmationCode & { setId?: string; setVersion?: number; allocationIds?: string[] };

type CodeConfirmProps = {
  id: string;
  /** Server clock minus device clock, from the last reading. */
  offsetMs: number;
  /** The exact allocations on the page (`setKey`); a code for any other list is not used. */
  covers: string;
  requestCode: () => Promise<SentCode>;
  confirm: (request: CodeRequest, code: string) => Promise<unknown>;
  /** Reads the state again; afterwards the page shows what the server holds. */
  onRead: () => Promise<unknown>;
  onConfirmed: () => Promise<unknown>;
};

/**
 * The one-time code of a result confirmation (D-291): a security control, not a signature. Nothing is
 * sent by itself, and the code and its request live in component memory only.
 */
function CodeConfirm({ id, offsetMs, covers, requestCode, confirm, onRead, onConfirmed }: CodeConfirmProps) {
  const { t } = useTranslation("market");
  const { locale = "fa" } = useRouter();
  const [request, setRequest] = useState<CodeRequest | null>(null);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState<string | undefined>(undefined);
  const [message, setMessage] = useState<Message | null>(null);
  const [resendAt, setResendAt] = useState<number | null>(null);
  const [busy, setBusy] = useState<"code" | "confirm" | null>(null);
  const [done, setDone] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const lock = useRef(false);
  const fieldId = `confirm-code-${id}`;

  const drop = useCallback(() => {
    setRequest(null);
    setCode("");
    setCodeError(undefined);
  }, []);

  // The result changed while the page was open: a code asked for the former list must not confirm this one.
  const shown = useRef({ covers, asked: false });
  useEffect(() => {
    shown.current.asked = request !== null;
  }, [request]);
  useEffect(() => {
    if (shown.current.covers === covers) return;
    shown.current.covers = covers;
    setDone(false);
    if (!shown.current.asked) return;
    drop();
    setMessage({ tone: "warning", text: t("market:confirmation.error.CONFIRMATION_SET_CHANGED") });
  }, [covers, drop, t]);

  const requestId = request?.id;
  useEffect(() => {
    if (requestId) document.getElementById(fieldId)?.focus();
  }, [requestId, fieldId]);
  useEffect(() => {
    if (resendAt === null) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [resendAt]);

  /** One request at a time, and none is repeated by itself. */
  async function run(kind: "code" | "confirm", action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(kind);
    setMessage(null);
    setCodeError(undefined);
    try {
      await action();
    } catch (err) {
      const reason = isMarketApiError(err) ? err.code : "UNEXPECTED";
      const status = isMarketApiError(err) ? err.status : 0;
      if (kind === "confirm" && (reason === "CONFIRMATION_CODE_INVALID" || reason === "CONFIRMATION_REQUEST_INVALID")) {
        setCodeError(t("market:confirmation.error.CONFIRMATION_CODE_INVALID"));
        return;
      }
      const at = nextCodeAt(isMarketApiError(err) ? err.details : undefined);
      if (at !== null) setResendAt(at);
      const unknown = outcomeUnknown(kind, reason, status);
      // Without an answer there is no request a code could belong to, and an earlier code may be void.
      if (endsRequest(reason) || (unknown && kind === "code")) drop();
      setMessage({
        tone: unknown ? "warning" : "error",
        text: unknown
          ? t(`market:confirmation.error.${kind}Unknown`)
          : t([`market:confirmation.error.${reason}`, `market:errors.${reason}`, "market:errors.UNEXPECTED"]),
      });
      if (unknown || endsRequest(reason)) await onRead();
    } finally {
      setBusy(null);
      lock.current = false;
    }
  }

  async function recorded() {
    drop();
    setDone(true);
    await onConfirmed();
  }

  const ask = () =>
    run("code", async () => {
      const sent = await requestCode();
      if (sent.alreadyVerified) return recorded();
      setResendAt(sent.resendAvailableAt ? Date.parse(sent.resendAvailableAt) : null);
      if (sent.allocationIds && setKey(sent.allocationIds) !== covers) {
        drop();
        setMessage({ tone: "warning", text: t("market:confirmation.error.CONFIRMATION_SET_CHANGED") });
        await onRead();
        return;
      }
      setCode("");
      setRequest({ id: sent.requestId, set: sent.setId !== undefined && sent.setVersion !== undefined ? { setId: sent.setId, setVersion: sent.setVersion } : undefined });
      // The message may still arrive, and its code is valid: the code step opens either way.
      setMessage(sent.sendOutcome === "unknown"
        ? { tone: "warning", text: t("market:confirmation.codeSentUnknown") }
        : { tone: "success", text: t("market:confirmation.codeSent") });
    });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!request || code.length !== OTP_DIGIT_COUNT) return;
    void run("confirm", async () => {
      await confirm(request, code);
      await recorded();
    });
  };

  if (done) return <Alert tone="success">{t("market:confirmation.recorded")}</Alert>;

  const wait = resendAt === null ? 0 : Math.max(0, Math.ceil((resendAt - now - offsetMs) / 1000));
  const askLabel =
    wait > COUNTED_WAIT_S ? t("market:confirmation.resendAt", { time: formatInstant(new Date(resendAt!).toISOString(), locale) })
    : wait > 0 ? t("market:confirmation.resendIn", { seconds: formatInteger(wait, locale) })
    : t(request ? "market:confirmation.resend" : "market:confirmation.requestCode");
  return (
    <div className={styles.inlineForm}>
      <div aria-live="polite">{message ? <Alert tone={message.tone}>{message.text}</Alert> : null}</div>
      {request ? (
        <form className={styles.confirmForm} onSubmit={submit} noValidate>
          <OtpField
            id={fieldId}
            label={t("market:confirmation.codeLabel")}
            helpText={t("market:confirmation.codeHelp")}
            value={code}
            onChange={setCode}
            required
            disabled={busy !== null}
            error={codeError}
          />
          <div className={styles.actions}>
            <Button type="submit" loading={busy === "confirm"} disabled={busy !== null || code.length !== OTP_DIGIT_COUNT}>
              {t("market:confirmation.submit")}
            </Button>
            <Button type="button" variant="tertiary" loading={busy === "code"} disabled={busy !== null || wait > 0} onClick={() => void ask()}>
              {askLabel}
            </Button>
          </div>
        </form>
      ) : (
        <div className={styles.actions}>
          <Button type="button" loading={busy === "code"} disabled={busy !== null || wait > 0} onClick={() => void ask()}>{askLabel}</Button>
        </div>
      )}
    </div>
  );
}

/** The state in words. It takes the focus after a confirmation, when the form it replaces is gone. */
function StateNote({ side, state, variant, at, noteRef }: {
  side: "organizer" | "participant"; state: ConfirmationState; variant: ReturnType<typeof noteVariant>; at?: string | null; noteRef?: RefObject<HTMLDivElement | null>;
}) {
  const { t } = useTranslation("market");
  const tone = state === "established" ? "success" : state === "suspended" || variant === "referred" ? "warning" : "info";
  return (
    <div ref={noteRef} tabIndex={-1} className={styles.stateNote}>
      <Alert tone={tone}>
        {t(variant ? `market:confirmation.${variant}` : `market:confirmation.note.${side}.${state}`)}
        {state === "established" && at ? <> <Instant iso={at} /></> : null}
      </Alert>
    </div>
  );
}

function Deadline({ iso, offsetMs }: { iso: string; offsetMs: number }) {
  const { t } = useTranslation("market");
  return (
    <p className={styles.deadline}>
      <span>{t("market:fields.confirmDeadline")}: <strong><Instant iso={iso} /></strong></span>
      <TimeLeft targetIso={iso} offsetMs={offsetMs} label={t("market:timeLeft.toConfirm")} />
    </p>
  );
}

/** A result of a test account is no real transaction (D-362), and is never shown without saying so. */
const TestBadge = ({ test }: { test: boolean }) => {
  const { t } = useTranslation("market");
  return test ? <span className={`${styles.badge} ${styles.tone_info}`}>{t("market:confirmation.testResult")}</span> : null;
};

/** What the confirmation brings about, and for a test account that all of it is test data. */
function Effect({ test }: { test: boolean }) {
  const { t } = useTranslation("market");
  return (
    <>
      <p className={styles.note}>{t("market:confirmation.effect")}</p>
      {test ? <p className={styles.note}><strong>{t("market:confirmation.testEffect")}</strong></p> : null}
    </>
  );
}

/** The organizer confirms every allocation still open with one code, bound to exactly the list shown here. */
function OrganizerConfirmation({ competition, rows, test, read, onChanged, onConfirmed }: {
  competition: CompetitionState; rows: Allocation[]; test: boolean; read: LoadState<Read<ResultConfirmation>>; onChanged: () => Promise<void>; onConfirmed: () => void;
}) {
  const { t } = useTranslation("market");
  const id = competition.opportunityId;
  const set = read.data?.value.openSet ?? null;
  const covered = set ? set.allocationIds.map((allocationId) => rows.find((row) => row.allocationId === allocationId)) : [];
  // An allocation of the set that the list does not have yet: nobody confirms what the page cannot show.
  const missing = covered.includes(undefined);
  const covers = setKey(set?.allocationIds ?? []);
  useEffect(() => {
    if (missing) void onChanged();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missing, covers, read.data]);

  if (read.error && !read.data) return <ErrorBlock error={read.error} onRetry={() => void read.reload()} />;
  if (!read.data) return <LoadingBlock label={t("market:loading")} />;
  if (!set) return null;
  const { value, offsetMs } = read.data;
  const deadlines = value.allocations.filter((a) => set.allocationIds.includes(a.allocationId) && a.confirmDeadline).map((a) => a.confirmDeadline!);
  const first = deadlines.sort((a, b) => Date.parse(a) - Date.parse(b))[0];
  const reload = () => Promise.all([read.reload(), onChanged()]);
  return (
    <section className={styles.confirmBox} aria-labelledby="confirm-set-title">
      <div className={styles.badges}>
        <h3 id="confirm-set-title" className={styles.confirmTitle}>{t("market:confirmation.organizerTitle")}</h3>
        <TestBadge test={test} />
      </div>
      <p className={styles.note}>{t("market:confirmation.organizerLead")}</p>
      {missing ? <LoadingBlock label={t("market:loading")} /> : (
        <>
          <ul className={styles.confirmList}>
            {(covered as Allocation[]).map((row) => (
              <li key={row.allocationId}>
                <strong className="ltr-isolate">{row.alias}</strong>
                {/* Isolated: in Persian text the units of two amounts in one line change places. */}
                <bdi>{t("market:fields.allocatedQuantity")}: <Amount value={row.quantity} unit={competition.quantityUnit} /></bdi>
                <bdi>{t("market:fields.unitPrice")}: <Amount value={row.unitPrice} unit={competition.priceUnit ?? competition.transactionCurrency} /></bdi>
              </li>
            ))}
          </ul>
          {first ? <Deadline iso={first} offsetMs={offsetMs} /> : null}
          <CodeConfirm
            id="set"
            offsetMs={offsetMs}
            covers={covers}
            requestCode={() => marketApi.requestResultCode(id)}
            confirm={(request, code) => marketApi.confirmResult(id, { ...request.set!, requestId: request.id, code })}
            onRead={reload}
            onConfirmed={async () => {
              await reload();
              onConfirmed();
            }}
          />
        </>
      )}
      <Effect test={test} />
    </section>
  );
}

function AllocationCard({ competition, row, test, organizerView, onChanged }: {
  competition: CompetitionState; row: Allocation; test: boolean; organizerView: AllocationConfirmation | null; onChanged: () => Promise<void>;
}) {
  const { t } = useTranslation("market");
  const id = competition.opportunityId;
  const side = competition.viewerIsOrganizer ? "organizer" as const : "participant" as const;
  const reads = side === "participant" && row.mine && row.status === "provisional";
  const own = useConfirmation<AllocationConfirmation>(
    reads ? () => marketApi.getAllocationConfirmation(id, row.allocationId) : null, [id, row.allocationId, reads], (view) => isWaiting(view.state));
  const note = useRef<HTMLDivElement>(null);

  const view = reads ? own.data?.value ?? null : organizerView;
  // What the list says about a finished allocation is newer than an earlier reading of its confirmation.
  const state = stateOfRow(row) ?? view?.state ?? null;
  const variant = view !== null && view.state === state ? noteVariant(view) : null;
  const open = reads && view !== null && canConfirm(view);
  const deadline = view?.confirmDeadline ?? null;
  const reload = () => Promise.all([own.reload(), onChanged()]);

  return (
    <li className={styles.card}>
      <div className={styles.badges}>
        <span className={`${styles.badge} ${styles[`tone_${state === "established" ? "success" : state === "lapsed" || state === "released" ? "neutral" : "warning"}`]}`}>
          {t(state ? `market:confirmation.state.${state}` : `market:allocationStatus.${row.status}`)}
        </span>
        {row.reserveInvitation ? <span className={`${styles.badge} ${styles.tone_info}`}>{t("market:allocation.reserve")}</span> : null}
        <TestBadge test={test} />
        {row.mine ? <span className={`${styles.badge} ${styles.tone_brand}`}>{t("market:ranking.you")}</span> : null}
      </div>
      <dl className={styles.terms}>
        <Term label={t("market:fields.alias")}><span className="ltr-isolate">{row.alias}</span></Term>
        <Term label={t("market:fields.rank")}><Amount value={String(row.rank)} /></Term>
        <Term label={t("market:fields.allocatedQuantity")}><Amount value={row.quantity} unit={competition.quantityUnit} /></Term>
        <Term label={t("market:fields.unitPrice")}><Amount value={row.unitPrice} unit={competition.priceUnit ?? competition.transactionCurrency} /></Term>
        {deadline && !open && !(state && !isWaiting(state)) ? <Term label={t("market:fields.confirmDeadline")}><Instant iso={deadline} /></Term> : null}
        {view?.ownConfirmedAt ? <Term label={t("market:fields.ownConfirmedAt")}><Instant iso={view.ownConfirmedAt} /></Term> : null}
      </dl>
      {reads && own.error && !own.data ? <ErrorBlock error={own.error} onRetry={() => void own.reload()} /> : null}
      {reads && own.loading && !own.data ? <LoadingBlock label={t("market:loading")} /> : null}
      {state && !open ? <StateNote side={side} state={state} variant={variant} at={view?.establishedAt ?? row.finalizedAt} noteRef={note} /> : null}
      {state === "established" && (row.mine || side === "organizer") ? <Counterparty allocationId={row.allocationId} alias={row.alias} /> : null}
      {open && own.data ? (
        <div className={styles.inlineForm}>
          <p className={styles.note}>{t(`market:confirmation.lead.${state === "awaiting_you" ? "awaiting_you" : "announced"}`)}</p>
          {deadline ? <Deadline iso={deadline} offsetMs={own.data.offsetMs} /> : null}
          <CodeConfirm
            id={row.allocationId}
            offsetMs={own.data.offsetMs}
            covers={row.allocationId}
            requestCode={() => marketApi.requestAllocationCode(id, row.allocationId)}
            confirm={(request, code) => marketApi.confirmAllocation(id, row.allocationId, { requestId: request.id, code })}
            onRead={reload}
            onConfirmed={async () => {
              await reload();
              window.requestAnimationFrame(() => note.current?.focus());
            }}
          />
          <Effect test={test} />
          {/* No way to decline: the winner confirms, or the allocation lapses at the deadline (OD-100). */}
          <p className={styles.note}>
            {t("market:confirmation.noAnswer")} <Link href="/auth/support">{t("market:confirmation.support")}</Link>
          </p>
        </div>
      ) : null}
    </li>
  );
}

/**
 * The result after the end: what was selected, who still has to confirm it and until when (D-291).
 * Nothing about the other side is shown but whether its confirmation is pending; an established
 * allocation offers the details of the other side (`Counterparty`).
 */
export function AllocationPanel({ competition, list, onChanged }: { competition: CompetitionState; list: AllocationList; onChanged: () => Promise<void> }): ReactNode {
  const { t } = useTranslation("market");
  const id = competition.opportunityId;
  const { me, failed, offline } = useSessionMe();
  // Also after the listing ended: what was begun with a test account stays a test.
  const test = Boolean(me?.syntheticTest);
  const organizer = competition.viewerIsOrganizer;
  const asked = organizer && list.items.length > 0;
  const result = useConfirmation<ResultConfirmation>(
    asked ? () => marketApi.getResultConfirmation(id) : null, [id, asked], (value) => value.allocations.some((a) => isWaiting(a.state)));
  const [confirmed, setConfirmed] = useState(false);
  const receipt = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (confirmed) receipt.current?.focus();
  }, [confirmed]);
  const views = new Map(result.data?.value.allocations.map((view) => [view.allocationId, view]));
  return (
    <div className={styles.stack}>
      {/* Without the account nobody can tell a test from a real result, and a missing mark would read as real. */}
      {!me && (failed || offline) && list.items.length > 0 ? <Alert tone="warning">{t("market:confirmation.testUnread")}</Alert> : null}
      {list.onHold ? <Alert tone="warning">{t("market:allocation.onHold")}</Alert> : null}
      {list.items.length === 0 ? (
        <EmptyBlock title={t(organizer ? "market:allocation.noneOrganizer" : "market:allocation.noneParticipant")} />
      ) : (
        <>
          {/* The form is gone after its set was confirmed; the receipt takes its place and the focus. */}
          {confirmed ? <div ref={receipt} tabIndex={-1} className={styles.stateNote}><Alert tone="success">{t("market:confirmation.recorded")}</Alert></div> : null}
          {organizer ? <OrganizerConfirmation competition={competition} rows={list.items} test={test} read={result} onChanged={onChanged} onConfirmed={() => setConfirmed(true)} /> : null}
          <ul className={styles.allocationList}>
            {list.items.map((row) => (
              <AllocationCard key={row.allocationId} competition={competition} row={row} test={test} organizerView={views.get(row.allocationId) ?? null} onChanged={onChanged} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
