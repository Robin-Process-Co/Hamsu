import Link from "next/link";
import { useRouter } from "next/router";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "next-i18next/pages";
import {
  VerificationRequestError,
  completeUndertakingAcceptance,
  fetchUndertaking,
  isAuthIntegrationError,
  startUndertakingAcceptance,
  type UndertakingStatus,
} from "@/lib/auth/api";
import { OTP_DIGIT_COUNT } from "@/lib/auth/password";
import { signInPath } from "@/lib/auth/sessionHold";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { OtpField } from "@/components/ui/OtpField";
import { formatSessionTime } from "./sessionsModel";
import styles from "./account.module.css";

type Message = { tone: "error" | "warning" | "success"; text: string };
type Request = { id: string; resendAt: number };

/** After these the text or the signer is another one: the pending request can no longer be used. */
const REQUEST_VOID = new Set(["UNDERTAKING_VERSION_CHANGED", "UNDERTAKING_SIGNER_CHANGED"]);
/** The way on is the verification page. */
const TO_VERIFICATION = new Set(["IDENTITY_NOT_VERIFIED", "MOBILE_NOT_VERIFIED", "TRADING_PARTY_NOT_ESTABLISHED"]);
const NOT_A_REFUSAL = new Set(["OUTCOME_UNKNOWN", "SMS_NOT_AVAILABLE"]);

/**
 * The standing platform-fee undertaking (D-198, D-282). The server decides whether one is in force,
 * who may accept it and whether it is accepted; this shows its text and carries the person's explicit
 * decision and the code. The code and the request live in component memory only.
 */
export function Undertaking({ locale }: { locale: "fa" | "en" }) {
  const { t } = useTranslation(["account", "verification", "common"]);
  const router = useRouter();
  const [status, setStatus] = useState<UndertakingStatus | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [request, setRequest] = useState<Request | null>(null);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState<string | undefined>(undefined);
  const [message, setMessage] = useState<Message | null>(null);
  const [toVerification, setToVerification] = useState(false);
  const [busy, setBusy] = useState<"start" | "complete" | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const lock = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async (): Promise<UndertakingStatus | null> => {
    setLoadFailed(false);
    try {
      const next = await fetchUndertaking();
      setStatus(next);
      return next;
    } catch (err) {
      if (isAuthIntegrationError(err) && err.code === "UNAUTHORIZED") void router.replace(signInPath());
      else setLoadFailed(true);
      return null;
    }
  }, [router]);

  useEffect(() => {
    void load();
  }, [load]);

  const requestId = request?.id;
  useEffect(() => {
    if (!requestId) return;
    document.getElementById("undertaking-code")?.focus();
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [requestId]);

  function drop() {
    setRequest(null);
    setCode("");
  }

  function accepted(acceptedAt: string) {
    drop();
    setMessage(null);
    setStatus((s) => (s ? { ...s, acceptedAt } : s));
    window.requestAnimationFrame(() => heading.current?.focus());
  }

  /** One request at a time, and none is repeated by itself. */
  async function run(kind: "start" | "complete", action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    const shown = status?.undertaking?.versionId;
    setBusy(kind);
    setMessage(null);
    setCodeError(undefined);
    setToVerification(false);
    try {
      await action();
    } catch (err) {
      const failure = err instanceof VerificationRequestError ? err : null;
      const reason = failure?.code ?? "";
      if (failure?.status === 401) {
        void router.replace(signInPath());
        return;
      }
      if (kind === "complete" && reason === "VALIDATION") {
        setCodeError(t("account:undertaking.error.CODE_REFUSED"));
        return;
      }
      if (REQUEST_VOID.has(reason)) drop();
      setToVerification(TO_VERIFICATION.has(reason));
      // After a lost answer or a new version, what the server now holds decides what is shown.
      const current = REQUEST_VOID.has(reason) || reason === "OUTCOME_UNKNOWN" ? await load() : null;
      if (current?.acceptedAt) {
        accepted(current.acceptedAt);
        return;
      }
      // Another version took effect meanwhile. The pending request belongs to the text that was read,
      // so its answer must never be shown as an acceptance of the new one.
      const replaced = current !== null && current.undertaking?.versionId !== shown;
      if (replaced) drop();
      setMessage({
        tone: NOT_A_REFUSAL.has(reason) ? "warning" : "error",
        text: t([
          `account:undertaking.error.${replaced ? "UNDERTAKING_VERSION_CHANGED" : reason === "OUTCOME_UNKNOWN" ? `${kind}Unknown` : reason}`,
          `verification:error.${reason}`,
          "verification:error.default",
        ]),
      });
    } finally {
      setBusy(null);
      lock.current = false;
    }
  }

  if (loadFailed && !status) {
    return (
      <Alert tone="error">
        {t("account:undertaking.loadFailed")}{" "}
        <Button type="button" variant="tertiary" onClick={() => void load()}>
          {t("common:tryAgain")}
        </Button>
      </Alert>
    );
  }
  if (!status) {
    return (
      <p className={styles.muted} role="status">
        {t("common:loading")}
      </p>
    );
  }
  const undertaking = status.undertaking;
  if (!undertaking) {
    return (
      <Alert tone="info" title={t("account:undertaking.noneTitle")}>
        {t("account:undertaking.noneBody")}
      </Alert>
    );
  }

  const start = () =>
    run("start", async () => {
      const result = await startUndertakingAcceptance({ versionId: undertaking.versionId, language: locale });
      if (result.alreadyAccepted) return accepted(result.acceptedAt);
      setNow(Date.now());
      setCode("");
      setRequest({ id: result.requestId, resendAt: Date.parse(result.resendAvailableAt) });
      // The message may still arrive, and its code is valid: the code step opens either way.
      setMessage(
        result.sendOutcome === "unknown"
          ? { tone: "warning", text: t("account:undertaking.codeSentUnknown") }
          : { tone: "success", text: t("account:undertaking.codeSent") },
      );
    });
  const complete = (event: FormEvent) => {
    event.preventDefault();
    if (!request || code.length !== OTP_DIGIT_COUNT) return;
    void run("complete", async () => accepted((await completeUndertakingAcceptance(request.id, code)).acceptedAt));
  };
  const wait = request ? Math.max(0, Math.ceil((request.resendAt - now) / 1000)) : 0;

  return (
    <section className={styles.card} aria-labelledby="undertaking-title">
      <div className={styles.cardHeader}>
        <h2 id="undertaking-title" ref={heading} tabIndex={-1} className={styles.cardTitle}>
          {t(status.acceptedAt ? "account:undertaking.acceptedTitle" : "account:undertaking.readTitle")}
        </h2>
        <p className={styles.muted}>
          {t("account:undertaking.version", {
            n: undertaking.versionNumber.toLocaleString(locale === "fa" ? "fa-IR" : "en-GB"),
            date: formatSessionTime(undertaking.effectiveAt, locale),
          })}
        </p>
      </div>
      {status.acceptedAt ? (
        <Alert tone="success">{t("account:undertaking.acceptedBody", { date: formatSessionTime(status.acceptedAt, locale) })}</Alert>
      ) : (
        <p className={styles.muted}>{t("account:undertaking.lead")}</p>
      )}
      <div className={styles.legalText}>{undertaking.text[locale]}</div>
      <div aria-live="polite">
        {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}
        {toVerification ? (
          <Link className={styles.nextLink} href="/verification">
            {t("account:undertaking.toVerification")}
          </Link>
        ) : null}
      </div>
      {status.acceptedAt ? null : request ? (
        <form className={styles.codeForm} onSubmit={complete} noValidate>
          <OtpField
            id="undertaking-code"
            label={t("account:undertaking.codeLabel")}
            helpText={t("account:undertaking.codeHelp")}
            value={code}
            onChange={setCode}
            required
            disabled={busy !== null}
            error={codeError}
          />
          <div className={styles.codeActions}>
            <Button type="submit" loading={busy === "complete"} disabled={busy !== null || code.length !== OTP_DIGIT_COUNT}>
              {t("account:undertaking.confirm")}
            </Button>
            <Button type="button" variant="tertiary" loading={busy === "start"} disabled={busy !== null || wait > 0} onClick={() => void start()}>
              {wait > 0
                ? t("verification:journey.resendIn", { seconds: wait.toLocaleString(locale === "fa" ? "fa-IR" : "en-GB") })
                : t("account:undertaking.resend")}
            </Button>
          </div>
        </form>
      ) : (
        <div className={styles.codeActions}>
          <Button type="button" loading={busy === "start"} disabled={busy !== null} onClick={() => void start()}>
            {t("account:undertaking.accept")}
          </Button>
        </div>
      )}
    </section>
  );
}
