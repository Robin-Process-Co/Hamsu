import { useRouter } from "next/router";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "next-i18next/pages";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { SelectField, TextAreaField } from "@/components/ui/TextField";
import {
  PRIVACY_REQUEST_TYPES, VerificationRequestError, fetchPrivacyRequests, isAuthIntegrationError, sendPrivacyRequest,
  type PrivacyRequest, type PrivacyRequestType,
} from "@/lib/auth/api";
import { signInPath, useAsksBeforeLeaving } from "@/lib/auth/sessionHold";
import { formatSessionTime } from "./sessionsModel";
import styles from "./account.module.css";

type Notice = { tone: "error" | "warning" | "success"; text: string };
const DESCRIPTION_MAX = 2000;

export const isOpenRequest = (request: PrivacyRequest) => request.status === "received" || request.status === "in_review";

/** The requests of this account with their answers, as the server holds them. */
export function PrivacyRequestList({ requests, locale }: { requests: PrivacyRequest[]; locale: "fa" | "en" }) {
  const { t } = useTranslation("account");
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section className={styles.card} aria-labelledby="privacy-requests-title">
      <h2 id="privacy-requests-title" className={styles.cardTitle}>{t("requests.listTitle")}</h2>
      {requests.length === 0 ? <p className={styles.muted}>{t("requests.none")}</p> : (
        <ul className={styles.sessionList}>
          {requests.map((request) => {
            const shown = open === request.id;
            const name = t(`requests.type.${request.type}`);
            return (
              <li key={request.id} className={styles.acceptedRow}>
                <div className={styles.sessionRow}>
                  <div className={styles.sessionText}>
                    <p className={styles.sessionName}>{name}<span className={styles.badge}>{t(`requests.status.${request.status}`)}</span></p>
                    <p className={styles.muted}>
                      {t("requests.reference")} <bdi dir="ltr">{request.reference}</bdi>{t("requests.sentOn", { date: formatSessionTime(request.createdAt, locale) })}
                    </p>
                  </div>
                  <Button type="button" variant="tertiary" aria-expanded={shown} aria-label={`${t(shown ? "requests.hide" : "requests.show")}: ${name}, ${request.reference}`} onClick={() => setOpen(shown ? null : request.id)}>
                    {t(shown ? "requests.hide" : "requests.show")}
                  </Button>
                </div>
                {shown ? (
                  <dl className={styles.requestText}>
                    <dt>{t("requests.yourText")}</dt>
                    <dd>{request.description ? <bdi>{request.description}</bdi> : t("requests.noText")}</dd>
                    <dt>{request.answeredAt ? t("requests.answerOn", { date: formatSessionTime(request.answeredAt, locale) }) : t("requests.answer")}</dt>
                    <dd>{request.answer ? <bdi>{request.answer}</bdi> : t("requests.noAnswer")}</dd>
                  </dl>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/**
 * Requests of a signed-in person about their own data (OD-127, D-350). Sending one approves, closes and deletes
 * nothing, and the page says so before anything is sent. It promises no time for an answer.
 */
export function PrivacyRequests({ locale }: { locale: "fa" | "en" }) {
  const { t } = useTranslation(["account", "common"]);
  const router = useRouter();
  const [requests, setRequests] = useState<PrivacyRequest[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [type, setType] = useState<PrivacyRequestType | "">("");
  const [description, setDescription] = useState("");
  const [errors, setErrors] = useState<{ type?: string; description?: string }>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const noticeRef = useRef<HTMLDivElement>(null);
  useAsksBeforeLeaving(description.trim() !== "");

  const load = useCallback(async (): Promise<PrivacyRequest[] | null> => {
    setFailed(false);
    try {
      const next = await fetchPrivacyRequests();
      setRequests(next);
      return next;
    } catch (err) {
      if (isAuthIntegrationError(err) && err.code === "UNAUTHORIZED") void router.replace(signInPath());
      else setFailed(true);
      return null;
    }
  }, [router]);
  const first = useRef(load);
  useEffect(() => { void first.current(); }, []);

  function tell(next: Notice) {
    setNotice(next);
    window.requestAnimationFrame(() => noticeRef.current?.focus());
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (lock.current) return;
    const missing = {
      type: type ? undefined : t("account:requests.typeMissing"),
      description: type === "correction" && !description.trim() ? t("account:requests.descriptionMissing") : undefined,
    };
    setErrors(missing);
    if (!type || missing.description) {
      document.getElementById(type ? "privacy-description" : "privacy-type")?.focus();
      return;
    }
    lock.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const sent = await sendPrivacyRequest({ type, description: description.trim() });
      setType("");
      setDescription("");
      await load();
      tell({ tone: "success", text: t("account:requests.sent", { reference: sent.reference }) });
    } catch (err) {
      const refusal = err instanceof VerificationRequestError ? err : null;
      if (refusal?.status === 401) return void router.replace(signInPath());
      if (refusal?.code === "OUTCOME_UNKNOWN") {
        // Only the list can say whether it arrived; nothing is sent again here.
        const held = (await load())?.some((request) => request.type === type && isOpenRequest(request));
        tell({ tone: "warning", text: t(held === undefined ? "account:requests.unknown" : held ? "account:requests.unknownHeld" : "account:requests.unknownNot") });
      } else if (refusal?.code === "PRIVACY_REQUEST_OPEN") {
        await load();
        tell({ tone: "warning", text: t("account:requests.alreadyOpen") });
      } else tell({ tone: "error", text: t("account:requests.refused") });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  if (failed && !requests) {
    return (
      <Alert tone="error">
        {t("account:requests.loadFailed")}{" "}
        <Button type="button" variant="tertiary" onClick={() => void load()}>{t("common:tryAgain")}</Button>
      </Alert>
    );
  }
  if (!requests) return <p className={styles.muted} role="status">{t("common:loading")}</p>;
  const waiting = requests.filter(isOpenRequest).map((request) => request.type);
  // The type that is chosen stays in the list, so an open request never empties the field under the reader.
  const choices = PRIVACY_REQUEST_TYPES.filter((entry) => entry === type || !waiting.includes(entry));
  return (
    <div className={styles.stack}>
      <div ref={noticeRef} tabIndex={-1} aria-live="polite" className={styles.notice}>
        {notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}
      </div>
      <section className={styles.card} aria-labelledby="privacy-new-title">
        <div className={styles.cardHeader}>
          <h2 id="privacy-new-title" className={styles.cardTitle}>{t("account:requests.newTitle")}</h2>
          <p className={styles.muted}>{t("account:requests.lead")}</p>
        </div>
        {choices.length === 0 ? <p className={styles.muted}>{t("account:requests.allOpen")}</p> : (
          <form className={styles.acceptForm} onSubmit={(event) => void onSubmit(event)} noValidate>
            <SelectField
              id="privacy-type"
              label={t("account:requests.typeLabel")}
              helpText={waiting.length > 0 ? t("account:requests.typeHelp") : undefined}
              placeholder={t("account:requests.typePlaceholder")}
              options={choices.map((entry) => ({ value: entry, label: t(`account:requests.type.${entry}`) }))}
              value={type}
              onChange={(event) => { setType(event.target.value as PrivacyRequestType | ""); setErrors({}); }}
              required
              requiredLabel={t("common:required")}
              disabled={busy}
              error={errors.type}
            />
            <TextAreaField
              id="privacy-description"
              label={t("account:requests.descriptionLabel")}
              helpText={t("account:requests.descriptionHelp")}
              value={description}
              onChange={(event) => { setDescription(event.target.value); setErrors({}); }}
              rows={4}
              maxLength={DESCRIPTION_MAX}
              required={type === "correction"}
              requiredLabel={t("common:required")}
              optionalLabel={t("common:optional")}
              disabled={busy}
              error={errors.description}
            />
            <div className={styles.codeActions}>
              <Button type="submit" loading={busy} disabled={busy}>{t("account:requests.send")}</Button>
            </div>
          </form>
        )}
      </section>
      {failed ? (
        <Alert tone="error">
          {t("account:requests.loadFailed")}{" "}
          <Button type="button" variant="tertiary" onClick={() => void load()}>{t("common:tryAgain")}</Button>
        </Alert>
      ) : null}
      <PrivacyRequestList requests={requests} locale={locale} />
    </div>
  );
}
