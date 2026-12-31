import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next/pages";
import { formatSessionTime } from "@/components/account/sessionsModel";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { CheckboxField } from "@/components/ui/TextField";
import {
  VerificationRequestError, acceptIdentityConsent, fetchIdentityConsent, isAuthIntegrationError, type ConsentKind, type IdentityConsent,
} from "@/lib/auth/api";
import { signInPath } from "@/lib/auth/sessionHold";
import styles from "./verification.module.css";

type Notice = { tone: "error" | "warning"; text: string };

/**
 * The notice that comes before identity data is sent (OD-119). The form it guards is not on the page until the
 * server has recorded an acceptance of the current text, so a browser cannot start sending before that. Whatever
 * cannot be read keeps the step closed. The text is the server's, plain and never translated here.
 *
 * An acceptance counts for every step with the same text: the mobile match and the video of the same person share one.
 */
export function ConsentGate({ kind, round, children }: {
  kind: ConsentKind;
  /** Grows when the service asked for a consent that this page believed it had: the notice is read again. */
  round: number;
  children: ReactNode;
}) {
  const { t } = useTranslation(["verification", "common"]);
  const router = useRouter();
  const locale = router.locale === "en" ? "en" : "fa";
  const toSignIn = useRef(() => undefined as void);
  toSignIn.current = () => void router.replace(signInPath());

  const [consent, setConsent] = useState<IdentityConsent | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const latest = useRef(0);
  const guarded = useRef<HTMLDivElement>(null);

  /** `null` when it could not be read, or when a newer read has begun. */
  const read = useRef(async (): Promise<IdentityConsent | null> => null);
  read.current = async () => {
    const id = ++latest.current;
    setConsent(null);
    setFailed(false);
    setChecked(false);
    setError(undefined);
    try {
      const next = await fetchIdentityConsent(kind);
      if (id !== latest.current) return null;
      setConsent(next);
      return next;
    } catch (err) {
      if (id !== latest.current) return null;
      if (isAuthIntegrationError(err) && err.code === "UNAUTHORIZED") toSignIn.current();
      else setFailed(true);
      return null;
    }
  };
  useEffect(() => {
    setNotice(null);
    void read.current();
    return () => { latest.current += 1; };
  }, [kind, round, retry]);

  async function accept(versionId: string) {
    if (lock.current) return;
    if (!checked) {
      setError(t("verification:consent.unchecked"));
      document.getElementById(`consent-${kind}`)?.focus();
      return;
    }
    lock.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const { acceptedAt } = await acceptIdentityConsent({ kind, versionId, language: locale });
      setConsent((current) => (current ? { ...current, acceptedAt } : current));
      window.requestAnimationFrame(() => guarded.current?.focus());
    } catch (err) {
      const refusal = err instanceof VerificationRequestError ? err : null;
      if (refusal?.status === 401) return toSignIn.current();
      if (refusal?.code === "CONSENT_VERSION_CHANGED") {
        if (await read.current()) setNotice({ tone: "warning", text: t("verification:consent.changed") });
      } else if (refusal?.code === "OUTCOME_UNKNOWN" || refusal?.code === "CONSENT_NOT_AVAILABLE") {
        // What the server holds now decides; the acceptance is never sent again by itself.
        const now = await read.current();
        if (now?.version && !now.acceptedAt) setNotice({ tone: "warning", text: t("verification:consent.unknown") });
      } else setNotice({ tone: "error", text: t([`verification:error.${refusal?.code}`, "verification:error.default"]) });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  if (failed) {
    return (
      <Alert tone="error">
        {t("verification:consent.loadFailed")}{" "}
        <Button variant="tertiary" onClick={() => setRetry((n) => n + 1)}>{t("common:tryAgain")}</Button>
      </Alert>
    );
  }
  if (!consent) return <p className={styles.muted} role="status">{t("common:loading")}</p>;
  const version = consent.version;
  if (!version) return <Alert tone="info" title={t("verification:consent.noneTitle")}>{t("verification:consent.noneBody")}</Alert>;

  const policy = (
    <a className={styles.policyLink} href={`${locale === "en" ? "/en" : ""}/privacy`} target="_blank" rel="noopener">{t("verification:consent.privacyLink")}</a>
  );
  if (consent.acceptedAt) {
    return (
      <div ref={guarded} tabIndex={-1} className={styles.guarded}>
        <p className={styles.muted}>{t("verification:consent.given", { date: formatSessionTime(consent.acceptedAt, locale) })} {policy}</p>
        {children}
      </div>
    );
  }
  return (
    <form className={styles.consent} noValidate onSubmit={(event) => { event.preventDefault(); void accept(version.id); }} aria-labelledby={`consent-${kind}-title`}>
      <h3 id={`consent-${kind}-title`}>{t("verification:consent.title")}</h3>
      <div className={styles.consentText}>{locale === "en" ? version.textEn : version.textFa}</div>
      {policy}
      <div aria-live="polite">{notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}</div>
      <CheckboxField
        id={`consent-${kind}`}
        label={locale === "en" ? version.checkboxEn : version.checkboxFa}
        checked={checked}
        onChange={(on) => { setChecked(on); setError(undefined); }}
        required
        error={error}
      />
      <p className={styles.muted}>{t("verification:consent.refusal")}</p>
      <div className={styles.actions}>
        <Button type="submit" loading={busy} disabled={busy}>{t("verification:consent.accept")}</Button>
      </div>
    </form>
  );
}
