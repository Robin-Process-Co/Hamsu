import { useRouter } from "next/router";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "next-i18next/pages";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { CheckboxField } from "@/components/ui/TextField";
import {
  VerificationRequestError, acceptLegalText, fetchAcceptedConsents, fetchLegalAcceptance, fetchLegalText, fetchOwnTestText, isAuthIntegrationError,
  type AcceptedConsent, type LegalAcceptance as Acceptance,
} from "@/lib/auth/api";
import { signInPath } from "@/lib/auth/sessionHold";
import type { LegalDocument, LegalKind } from "@/lib/legal/documents";
import { formatSessionTime } from "./sessionsModel";
import styles from "./account.module.css";

type Language = "fa" | "en";
type Notice = { tone: "error" | "warning" | "success"; text: string };
/** `consents` null: only that list could not be read. What is due is shown all the same. */
type Shown = Acceptance & { consents: AcceptedConsent[] | null };

/** A text of the test environment never looks like a real one (D-362). */
function TestMark({ test }: { test: boolean }) {
  const { t } = useTranslation("common");
  return test ? <> <span className={styles.badge}>{t("common:legal.test")}</span></> : null;
}

const count = (n: string | number, locale: Language) => Number(n).toLocaleString(locale === "fa" ? "fa-IR" : "en-GB");

/** A published version, or a message with a way to try again. It is read only when it is on the page. */
function VersionText({ kind, version, test, language, onRead }: { kind: LegalKind; version: string; test: boolean; language: Language; onRead?: () => void }) {
  const { t } = useTranslation(["account", "common"]);
  const [text, setText] = useState<LegalDocument | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const told = useRef(onRead);
  told.current = onRead;
  useEffect(() => {
    let current = true;
    setFailed(false);
    (test ? fetchOwnTestText : fetchLegalText)(kind, version)
      .then((next) => {
        if (!current) return;
        setText(next);
        if (next) told.current?.();
        else setFailed(true);
      })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [kind, version, test, round]);
  if (failed) {
    return (
      <Alert tone="error">
        {t("common:legal.failed")}{" "}
        <Button type="button" variant="tertiary" onClick={() => setRound((n) => n + 1)}>{t("common:tryAgain")}</Button>
      </Alert>
    );
  }
  if (!text) return <p className={styles.muted} role="status">{t("common:loading")}</p>;
  return (
    <div className={styles.legalScroll} role="region" tabIndex={0} aria-label={t(`common:legal.${kind}`)} lang={language} dir={language === "fa" ? "rtl" : "ltr"}>
      {text.sections[language].map((section, n) => (
        <section key={n}>
          <h3>{section.title}</h3>
          {section.paragraphs.map((paragraph, n) => <p key={n}>{paragraph}</p>)}
        </section>
      ))}
    </div>
  );
}

/** One text that is due: its words, an empty box and one request. The box opens only after the text is on the page. */
function DueText({ kind, version, test, locale, onSettled }: { kind: LegalKind; version: string; test: boolean; locale: Language; onSettled: (code: string) => Promise<void> }) {
  const { t } = useTranslation(["account", "verification", "common"]);
  const [read, setRead] = useState(false);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [refused, setRefused] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const id = `accept-${kind}`;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (lock.current) return;
    if (!checked) {
      setError(t("account:legal.unchecked"));
      document.getElementById(id)?.focus();
      return;
    }
    lock.current = true;
    setBusy(true);
    setRefused(null);
    try {
      await acceptLegalText({ kind, version, language: locale, ...(test ? { test } : {}) });
      await onSettled("ACCEPTED");
    } catch (err) {
      const refusal = err instanceof VerificationRequestError ? err : null;
      const code = refusal?.status === 401 ? "UNAUTHORIZED" : refusal?.code ?? "";
      if (["UNAUTHORIZED", "LEGAL_TEXT_CHANGED", "OUTCOME_UNKNOWN"].includes(code)) {
        setChecked(false);
        await onSettled(code);
      } else setRefused(t("account:legal.refused"));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <section className={styles.card} aria-labelledby={`${id}-title`}>
      <div className={styles.cardHeader}>
        <h2 id={`${id}-title`} className={styles.cardTitle}>{t(`common:legal.${kind}`)}<TestMark test={test} /></h2>
        <p className={styles.muted}>{t("account:legal.versionToAccept", { n: count(version, locale) })}</p>
      </div>
      <VersionText kind={kind} version={version} test={test} language={locale} onRead={() => setRead(true)} />
      {read ? (
        <form className={styles.acceptForm} onSubmit={(event) => void onSubmit(event)} noValidate>
          <CheckboxField id={id} label={t(`account:legal.agree.${kind}`)} checked={checked} onChange={(on) => { setChecked(on); setError(undefined); }} required error={error} />
          {refused ? <Alert tone="error">{refused}</Alert> : null}
          <div className={styles.codeActions}>
            <Button type="submit" loading={busy} disabled={busy}>{t("account:legal.accept")}</Button>
          </div>
        </form>
      ) : null}
    </section>
  );
}

/** What was accepted, with the words of that time behind each entry. */
function Accepted({ shown, locale, onRetry }: { shown: Shown; locale: Language; onRetry: () => void }) {
  const { t } = useTranslation(["account", "common"]);
  const [open, setOpen] = useState<string | null>(null);
  const entries = [
    ...shown.accepted.map((entry) => ({ key: entry.id, test: entry.test, name: t(`common:legal.${entry.kind}`), version: entry.version, language: entry.language, at: entry.acceptedAt,
      text: () => <VersionText kind={entry.kind} version={entry.version} test={entry.test} language={entry.language} /> })),
    ...(shown.consents ?? []).map((entry) => ({ key: `${entry.kind}-${entry.number}`, test: false, name: t(`account:legal.consent.${entry.kind}`), version: String(entry.number), language: entry.language, at: entry.acceptedAt,
      text: () => (
        <div className={styles.legalText} lang={entry.language} dir={entry.language === "fa" ? "rtl" : "ltr"}>{`${entry.text}\n\n${entry.checkbox}`}</div>
      ) })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <section className={styles.card} aria-labelledby="accepted-title">
      <h2 id="accepted-title" className={styles.cardTitle}>{t("account:legal.acceptedTitle")}</h2>
      {shown.consents ? null : (
        <Alert tone="warning">
          {t("account:legal.consentsFailed")}{" "}
          <Button type="button" variant="tertiary" onClick={onRetry}>{t("common:tryAgain")}</Button>
        </Alert>
      )}
      {entries.length === 0 ? (shown.consents ? <p className={styles.muted}>{t("account:legal.acceptedNone")}</p> : null) : (
        <ul className={styles.sessionList}>
          {entries.map((entry) => (
            <li key={entry.key} className={styles.acceptedRow}>
              <div className={styles.sessionRow}>
                <div className={styles.sessionText}>
                  <p className={styles.sessionName}>{entry.name}<TestMark test={entry.test} /></p>
                  <p className={styles.muted}>
                    {t("account:legal.acceptedMeta", { n: count(entry.version, locale), date: formatSessionTime(entry.at, locale), language: t(entry.language === "fa" ? "common:persian" : "common:english") })}
                  </p>
                </div>
                <Button type="button" variant="tertiary" aria-expanded={open === entry.key} aria-label={`${t(open === entry.key ? "account:legal.hide" : "account:legal.show")}: ${entry.name}`} onClick={() => setOpen(open === entry.key ? null : entry.key)}>
                  {t(open === entry.key ? "account:legal.hide" : "account:legal.show")}
                </Button>
              </div>
              {open === entry.key ? entry.text() : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The terms and the privacy policy of a signed-in account (OD-124, OD-126): what it still has to accept and what it accepted.
 * The server decides both. Not accepting closes nothing but new activity, and this page says so.
 */
export function LegalAcceptance({ locale }: { locale: Language }) {
  const { t } = useTranslation(["account", "common"]);
  const router = useRouter();
  const [shown, setShown] = useState<Shown | null>(null);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async (): Promise<Shown | null> => {
    setFailed(false);
    try {
      const [acceptance, consents] = await Promise.all([fetchLegalAcceptance(), fetchAcceptedConsents().catch(() => null)]);
      const next = { ...acceptance, consents };
      setShown(next);
      return next;
    } catch (err) {
      if (isAuthIntegrationError(err) && err.code === "UNAUTHORIZED") void router.replace(signInPath());
      else setFailed(true);
      return null;
    }
  }, [router]);
  const first = useRef(load);
  useEffect(() => { void first.current(); }, []);

  /** After an acceptance, a new version or a lost answer, what the server holds now decides what is shown. */
  async function settled(kind: LegalKind, code: string) {
    if (code === "UNAUTHORIZED") return void router.replace(signInPath());
    const next = await load();
    const stillDue = next?.due.some((entry) => entry.kind === kind);
    if (code === "LEGAL_TEXT_CHANGED") setNotice({ tone: "warning", text: t("account:legal.changed") });
    else if (next && !stillDue) setNotice({ tone: "success", text: t("account:legal.done", { name: t(`common:legal.${kind}`) }) });
    else setNotice({ tone: "warning", text: t("account:legal.unknown") });
    window.requestAnimationFrame(() => noticeRef.current?.focus());
  }

  return (
    <>
      <div ref={noticeRef} tabIndex={-1} aria-live="polite" className={styles.notice}>
        {notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}
      </div>
      {failed ? (
        <Alert tone="error">
          {t("account:legal.loadFailed")}{" "}
          <Button type="button" variant="tertiary" onClick={() => void load()}>{t("common:tryAgain")}</Button>
        </Alert>
      ) : !shown ? <p className={styles.muted} role="status">{t("common:loading")}</p> : (
        <>
          {shown.due.length > 0 ? <p className={styles.muted}>{t("account:legal.dueLead")}</p> : null}
          {shown.due.map(({ kind, version, test }) => (
            <DueText key={`${kind}-${version}-${test}`} kind={kind} version={version} test={test} locale={locale} onSettled={(code) => settled(kind, code)} />
          ))}
          <Accepted shown={shown} locale={locale} onRetry={() => void load()} />
        </>
      )}
    </>
  );
}
