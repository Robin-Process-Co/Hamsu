import Link from "next/link";
import { useRouter } from "next/router";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "next-i18next/pages";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { OtpField } from "@/components/ui/OtpField";
import { SelectField, TextAreaField, TextField } from "@/components/ui/TextField";
import {
  VerificationRequestError, correctCategory, fetchCategoryCorrection, isAuthIntegrationError, sendCategoryCode, sendCategoryRequest,
  type CategoryCorrectionState, type CategoryRequest, type PersonCategory,
} from "@/lib/auth/api";
import { OTP_DIGIT_COUNT } from "@/lib/auth/password";
import { signInPath, useAsksBeforeLeaving } from "@/lib/auth/sessionHold";
import { countryOptions } from "@/lib/countries";
import { isValidIranianMobile, isValidIranianNationalId, toLatinDigits } from "@/lib/validation/iran";
import { formatSessionTime } from "./sessionsModel";
import styles from "./account.module.css";

type Locale = "fa" | "en";
type Notice = { tone: "error" | "warning" | "success"; text: string };
const EMPTY = { firstName: "", lastName: "", nationalId: "", mobile: "", nationality: "", reason: "", evidence: "" };
export type CategoryForm = typeof EMPTY;
type Field = keyof CategoryForm;
type Errors = Partial<Record<Field | "code", string>>;
const TEXT_MAX = 2000;

const fieldsOf = (target: PersonCategory, path: "self" | "request"): Field[] => [
  ...(target === "iranian_individual" ? (["firstName", "lastName", "nationalId", "mobile"] as const) : (["nationality"] as const)),
  ...(path === "request" ? (["reason", "evidence"] as const) : []),
];

/** The fields that are empty or cannot be right, each with the key of its text. The server checks all of them again. */
export function categoryProblems(target: PersonCategory, path: "self" | "request", form: CategoryForm): Partial<Record<Field, string>> {
  const wrong: Partial<Record<Field, string>> = {};
  for (const field of fieldsOf(target, path)) {
    const value = form[field].trim();
    if (!value) wrong[field] = "missing";
    else if (field === "nationalId" && !isValidIranianNationalId(value)) wrong[field] = "nationalIdWrong";
    else if (field === "mobile" && !isValidIranianMobile(value)) wrong[field] = "mobileWrong";
  }
  return wrong;
}

/** A request that waits for its answer, or the last one that was answered. */
export function CategoryRequestCard({ request, locale }: { request: CategoryRequest; locale: Locale }) {
  const { t } = useTranslation(["account", "dashboard"]);
  return (
    <section className={styles.card} aria-labelledby="category-request-title">
      <h2 id="category-request-title" className={styles.cardTitle}>
        {t("account:category.requestTitle")}<span className={styles.badge}>{t(`account:category.status.${request.status}`)}</span>
      </h2>
      <p className={styles.muted}>
        {t("account:category.reference")} <bdi dir="ltr">{request.reference}</bdi>{t("account:category.sentOn", { date: formatSessionTime(request.createdAt, locale) })}
      </p>
      <dl className={styles.requestText}>
        <dt>{t("account:category.asked")}</dt>
        <dd>{t(`dashboard:category.${request.targetCategory}`)}</dd>
        <dt>{request.answeredAt ? t("account:category.answerOn", { date: formatSessionTime(request.answeredAt, locale) }) : t("account:category.answer")}</dt>
        <dd>{request.answer ? <bdi>{request.answer}</bdi> : t("account:category.noAnswer")}</dd>
      </dl>
    </section>
  );
}

/**
 * Whether this account is registered as Iranian or not (OD-125, D-348). The server says which way is open: the person
 * alone with a code from the e-mail while no verification began, else a request that somebody reviews. What is typed
 * stays in component memory only.
 */
export function CategoryCorrection({ locale }: { locale: Locale }) {
  const { t } = useTranslation(["account", "auth", "dashboard", "verification", "common"]);
  const router = useRouter();
  const [state, setState] = useState<CategoryCorrectionState | null>(null);
  const [failed, setFailed] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState<Errors>({});
  const [challenge, setChallenge] = useState<{ id: string } | null>(null);
  /** The wait for a new code outlives a code that was used up. */
  const [resendAt, setResendAt] = useState(0);
  const [code, setCode] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [notice, setNotice] = useState<Notice | null>(null);
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState<"code" | "send" | null>(null);
  const lock = useRef(false);
  const noticeRef = useRef<HTMLDivElement>(null);
  const countries = useMemo(() => countryOptions(locale).filter((option) => option.value !== "IR"), [locale]);
  useAsksBeforeLeaving(Object.values(form).some((value) => value.trim() !== ""));

  const load = useCallback(async (): Promise<CategoryCorrectionState | null> => {
    setFailed(false);
    try {
      const next = await fetchCategoryCorrection();
      setState(next);
      return next;
    } catch (err) {
      if (isAuthIntegrationError(err) && err.code === "UNAUTHORIZED") void router.replace(signInPath());
      else setFailed(true);
      return null;
    }
  }, [router]);
  const first = useRef(load);
  useEffect(() => { void first.current(); }, []);

  const challengeId = challenge?.id;
  useEffect(() => {
    if (!challengeId) return;
    document.getElementById("category-code")?.focus();
  }, [challengeId]);
  useEffect(() => {
    if (!resendAt) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [resendAt]);

  function tell(next: Notice) {
    setNotice(next);
    window.requestAnimationFrame(() => noticeRef.current?.focus());
  }
  function clear() {
    setForm(EMPTY);
    setChallenge(null);
    setCode("");
  }
  function set(field: Field, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
    setErrors({});
  }

  const target = state?.targets[0] ?? null;
  const path = state?.path === "self" || state?.path === "request" ? state.path : null;

  /** True when everything is filled in; otherwise the first field that is not gets the focus. */
  function complete(): boolean {
    if (!target || !path) return false;
    const wrong = categoryProblems(target, path, form);
    const [firstWrong] = fieldsOf(target, path).filter((field) => wrong[field]);
    setErrors(Object.fromEntries(Object.entries(wrong).map(([field, key]) => [field, t(`account:category.${key}`)])));
    if (firstWrong) document.getElementById(`category-${firstWrong}`)?.focus();
    return !firstWrong;
  }

  function done() {
    clear();
    setChanged(true);
    tell({ tone: "success", text: t("account:category.changed") });
  }

  /** One request at a time, and none is repeated by itself. */
  async function run(kind: "code" | "send", action: () => Promise<void>) {
    if (lock.current || !target) return;
    lock.current = true;
    setBusy(kind);
    setNotice(null);
    setErrors({});
    try {
      await action();
    } catch (err) {
      const refusal = err instanceof VerificationRequestError ? err : null;
      // The target is the present type already: it was changed in another tab, and this page is behind.
      const reason = refusal?.code === "VALIDATION" && refusal.field === "targetCategory" ? "CATEGORY_CHANGED" : (refusal?.code ?? "");
      if (refusal?.status === 401) return void router.replace(signInPath());
      if (reason === "OUTCOME_UNKNOWN" && kind === "send") {
        // Only what the server holds now can say whether it arrived; nothing is sent again here.
        const current = await load();
        if (path === "self" && current?.category === target) return done();
        if (path === "request" && current?.openRequest) {
          clear();
          return tell({ tone: "success", text: t("account:category.unknownHeld") });
        }
        return tell({ tone: "warning", text: t(current ? "account:category.unknownNot" : "account:category.unknown") });
      }
      const field = refusal?.field;
      if (field && field in EMPTY && (reason === "VALIDATION" || reason === "DUPLICATE_IDENTIFIER")) {
        // This refusal uses the code up; what was typed stays.
        if (reason === "DUPLICATE_IDENTIFIER") {
          setChallenge(null);
          setCode("");
        }
        setErrors({ [field]: t(`account:category.${reason === "DUPLICATE_IDENTIFIER" ? "duplicate" : "refusedField"}`) });
        window.requestAnimationFrame(() => document.getElementById(`category-${field}`)?.focus());
        return;
      }
      if (reason === "VALIDATION" && path === "self") return setErrors({ code: t("account:category.codeRefused") });
      if (["CATEGORY_REVIEW_REQUIRED", "CATEGORY_REQUEST_NOT_NEEDED", "CATEGORY_CORRECTION_NOT_POSSIBLE", "CATEGORY_CHANGED", "CATEGORY_REQUEST_OPEN"].includes(reason)) {
        if (reason === "CATEGORY_CHANGED") clear();
        setChallenge(null);
        setCode("");
        await load();
      }
      // The service refuses a malformed field without a code or a name of the field.
      if (refusal?.status === 400 && reason === "REQUEST_FAILED") return tell({ tone: "error", text: t("account:category.error.entries") });
      tell({ tone: reason === "OUTCOME_UNKNOWN" ? "warning" : "error", text: t([`account:category.error.${reason}`, "account:category.error.default"]) });
    } finally {
      lock.current = false;
      setBusy(null);
    }
  }

  const wait = resendAt ? Math.max(0, Math.ceil((resendAt - now) / 1000)) : 0;
  const waiting = () => t("verification:journey.resendIn", { seconds: wait.toLocaleString(locale === "fa" ? "fa-IR" : "en-GB") });
  const details = () => (target === "iranian_individual"
    ? { firstName: form.firstName.trim(), lastName: form.lastName.trim(), nationalId: form.nationalId.trim(), mobile: form.mobile.trim() }
    : { nationality: form.nationality });
  const askCode = () => run("code", async () => {
    const issued = await sendCategoryCode();
    setNow(Date.now());
    setCode("");
    setChallenge({ id: issued.challengeId });
    setResendAt(Date.parse(issued.resendAvailableAt));
    setNotice({ tone: "success", text: t("account:category.codeSent") });
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!target || !path || !complete()) return;
    if (path === "request") {
      return void run("send", async () => {
        const sent = await sendCategoryRequest({ targetCategory: target, ...details(), reason: form.reason.trim(), evidence: form.evidence.trim() });
        clear();
        await load();
        tell({ tone: "success", text: t("account:category.requestSent", { reference: sent.reference }) });
      });
    }
    if (!challenge) return wait > 0 ? undefined : void askCode();
    if (code.length !== OTP_DIGIT_COUNT) return setErrors({ code: t("account:category.codeMissing") });
    void run("send", async () => {
      await correctCategory({ targetCategory: target, ...details(), challengeId: challenge.id, code });
      await load();
      done();
    });
  }

  if (failed && !state) {
    return (
      <Alert tone="error">
        {t("account:category.loadFailed")}{" "}
        <Button type="button" variant="tertiary" onClick={() => void load()}>{t("common:tryAgain")}</Button>
      </Alert>
    );
  }
  if (!state) return <p className={styles.muted} role="status">{t("common:loading")}</p>;

  const text = (field: "firstName" | "lastName" | "nationalId" | "mobile", extra: { help?: string; autoComplete: string; ltr?: "numeric" | "tel" }) => (
    <TextField
      id={`category-${field}`}
      label={t(`auth:${field}`)}
      helpText={extra.help}
      value={form[field]}
      onChange={(event) => set(field, extra.ltr ? toLatinDigits(event.target.value) : event.target.value)}
      maxLength={100}
      autoComplete={extra.autoComplete}
      isolateLtr={Boolean(extra.ltr)}
      inputMode={extra.ltr}
      required
      requiredLabel={t("common:required")}
      disabled={busy !== null}
      error={errors[field]}
    />
  );
  const area = (field: "reason" | "evidence") => (
    <TextAreaField
      id={`category-${field}`}
      label={t(`account:category.${field}`)}
      helpText={t(`account:category.${field}Help`)}
      value={form[field]}
      onChange={(event) => set(field, event.target.value)}
      rows={3}
      maxLength={TEXT_MAX}
      required
      requiredLabel={t("common:required")}
      disabled={busy !== null}
      error={errors[field]}
    />
  );

  return (
    <div className={styles.stack}>
      <div ref={noticeRef} tabIndex={-1} aria-live="polite" className={styles.notice}>
        {notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}
      </div>
      <p>{t("account:category.now")} <strong data-category={state.category}>{t(`dashboard:category.${state.category}`, { defaultValue: state.category })}</strong></p>
      {changed ? <Link className={styles.nextLink} href="/verification">{t("account:category.toVerification")}</Link> : null}
      {state.openRequest ? <CategoryRequestCard request={state.openRequest} locale={locale} /> : null}
      {!changed && !state.openRequest && state.path === "none" ? (
        <Alert tone="info">{t(`account:category.closed.${state.reason === "COMPANY_ACCOUNT" ? "COMPANY_ACCOUNT" : "ACCOUNT_NOT_ACTIVE"}`)}</Alert>
      ) : null}
      {!changed && !state.openRequest && target && path ? (
        <section className={styles.card} aria-labelledby="category-title">
          <div className={styles.cardHeader}>
            <h2 id="category-title" className={styles.cardTitle}>{t("account:category.changeTo", { category: t(`dashboard:category.${target}`) })}</h2>
            <p className={styles.muted}>{t(`account:category.lead.${path}`)}</p>
          </div>
          <ul className={styles.effects}>
            <li>{t(`account:category.effect.${target}`)}</li>
            <li>{t("account:category.effect.stays")}</li>
            {target === "non_iranian_individual" ? <li>{t("account:category.effect.citizen")}</li> : null}
          </ul>
          <form className={styles.acceptForm} onSubmit={onSubmit} noValidate>
            {target === "iranian_individual" ? (
              <>
                {text("firstName", { help: t("account:category.nameHelp"), autoComplete: "given-name" })}
                {text("lastName", { autoComplete: "family-name" })}
                {text("nationalId", { autoComplete: "off", ltr: "numeric" })}
                {text("mobile", { help: t("account:category.mobileHelp"), autoComplete: "tel", ltr: "tel" })}
              </>
            ) : (
              <SelectField
                id="category-nationality"
                label={t("auth:nationality")}
                placeholder={t("auth:selectCountry")}
                options={countries}
                value={form.nationality}
                onChange={(event) => set("nationality", event.target.value)}
                required
                requiredLabel={t("common:required")}
                disabled={busy !== null}
                error={errors.nationality}
              />
            )}
            {path === "request" ? <>{area("reason")}{area("evidence")}</> : null}
            {challenge ? (
              <OtpField
                id="category-code"
                label={t("account:category.codeLabel")}
                helpText={t("account:category.codeHelp")}
                value={code}
                onChange={(next) => { setCode(next); setErrors({}); }}
                required
                disabled={busy !== null}
                error={errors.code}
              />
            ) : null}
            <div className={styles.codeActions}>
              <Button type="submit" loading={busy === "send" || (busy === "code" && !challenge)} disabled={busy !== null || (path === "self" && !challenge && wait > 0)}>
                {path === "self" && !challenge && wait > 0 ? waiting() : t(`account:category.${path === "request" ? "sendRequest" : challenge ? "confirm" : "sendCode"}`)}
              </Button>
              {challenge ? (
                <Button type="button" variant="tertiary" loading={busy === "code"} disabled={busy !== null || wait > 0} onClick={() => void askCode()}>
                  {wait > 0 ? waiting() : t("account:category.resend")}
                </Button>
              ) : null}
            </div>
          </form>
        </section>
      ) : null}
      {!state.openRequest && state.lastAnswered ? <CategoryRequestCard request={state.lastAnswered} locale={locale} /> : null}
      {failed ? (
        <Alert tone="error">
          {t("account:category.loadFailed")}{" "}
          <Button type="button" variant="tertiary" onClick={() => void load()}>{t("common:tryAgain")}</Button>
        </Alert>
      ) : null}
    </div>
  );
}
