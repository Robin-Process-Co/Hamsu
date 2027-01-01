import Link from "next/link";
import { useRouter } from "next/router";
import { FormEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "next-i18next/pages";
import {
  VerificationRequestError,
  completeMobilePossession,
  startMobileOwnershipMatch,
  startMobilePossession,
  submitCompanyVerification,
  submitPassport,
  submitPassportImage,
  submitVisualKyc,
  type SessionMeResponse,
} from "@/lib/auth/api";
import { signInPath, useAsksBeforeLeaving } from "@/lib/auth/sessionHold";
import { recordableKind } from "@/lib/media/selfieRecording";
import { useSessionMe } from "@/lib/auth/useSessionMe";
import { OTP_DIGIT_COUNT } from "@/lib/auth/password";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { OtpField } from "@/components/ui/OtpField";
import { TextField } from "@/components/ui/TextField";
import { DateField } from "@/components/ui/DateField";
import { FileField, fileFieldLabels } from "@/components/ui/FileField";
import { dateFieldLabels } from "@/components/ui/dateFieldLabels";
import { isoToJalaliText, isoToParts, todayIso } from "@/lib/date/calendar";
import { IconArrowForward, IconCheck, IconRefresh } from "@/components/icons/MaterialIcon";
import { testAccountState } from "../dashboard/dashboardModel";
import { buildJourney, formatCount, type Journey, type JourneyStep, type StepId } from "./journeyModel";
import { ConsentGate } from "./ConsentGate";
import { EMPTY_FOREIGN_DRAFT, ForeignCompanyPanel, hasDraft, type ForeignCompanyDraft } from "./ForeignCompanyPanel";
import { EvidenceFile } from "./EvidenceFile";
import { EMPTY_PASSPORT, iranianNoteKey, PassportFields, passportErrors, passportSubmission } from "./PassportFields";
import { SelfieRecorder } from "./SelfieRecorder";
import { JourneyProgress, JourneyStepper, Preparation, STEP_META, StateBadge } from "./JourneyParts";
import styles from "./verification.module.css";
import { toAsciiDigits } from "@/lib/auth/otpInput";

/** D-118 maximum. The server enforces it; this only avoids a doomed upload. */
const VIDEO_MAX_BYTES = 5 * 1024 * 1024;
/** Provider-side unavailability is a warning, never a rejection (D-120). */
const UNAVAILABLE_CODES = new Set([
  "VISUAL_KYC_TEMPORARILY_UNAVAILABLE", "VISUAL_KYC_CLOSED_HOURS", "VISUAL_KYC_NOT_COMPARED", "SUBMISSION_IN_PROGRESS", "KYB_TEMPORARILY_UNAVAILABLE",
  "PROVIDER_NOT_ENABLED", "TEST_ACCOUNT_NOT_SENT", "PROVIDER_CLOSED_FOR_TEST", "OUTCOME_UNKNOWN", "CONSENT_REQUIRED",
  "CONSENT_NOT_AVAILABLE", "IDENTITY_TEST_CLOSED", "IDENTITY_TEST_USED", "IDENTITY_TEST_CODES_USED",
]);

/** After an answer that leaves the result of a video open, the text asks for about two minutes: so long it is not sent again. */
const VIDEO_WAIT_MS = 120_000;

type Message = { tone: "error" | "warning" | "success"; text: string; title?: string };
/** `uncertain`: an answer that stays on the step without a success; shown neither as success nor under the error title. */
type Done = { text: string; advance: boolean; uncertain?: boolean };

/**
 * Step-by-step verification for the signed-in applicant (RA1–RA3, RA9, §11).
 *
 * Every state comes from identity through `session/me`; the client never approves a step,
 * decides eligibility or stores applicant data in the browser. Each action calls the
 * existing identity endpoint once, then reloads the server facts and opens the next step.
 */
export function VerificationJourney() {
  const { t } = useTranslation(["verification", "common", "dashboard"]);
  const { locale } = useRouter();
  const session = useSessionMe();
  const me = session.me;
  const journey = me ? buildJourney(me) : null;
  const [selected, setSelected] = useState<StepId | null>(null);
  const [railOpen, setRailOpen] = useState(false);
  /** Confirmation carried to the next step after a successful action. */
  const [flash, setFlash] = useState<string | null>(null);
  const [foreignDraft, setForeignDraft] = useState(EMPTY_FOREIGN_DRAFT);
  useAsksBeforeLeaving(hasDraft(foreignDraft));
  const panelHeading = useRef<HTMLHeadingElement>(null);
  const userSelected = useRef(false);

  const serverCurrent = journey ? journey.currentStepId ?? journey.steps[journey.steps.length - 1]?.id ?? null : null;

  // Open on the server's current step until the applicant chooses another one.
  useEffect(() => {
    if (!serverCurrent || userSelected.current) return;
    setSelected(serverCurrent);
  }, [serverCurrent]);

  function choose(id: StepId, focus = true) {
    userSelected.current = true;
    setSelected(id);
    setFlash(null);
    setRailOpen(false);
    if (focus) window.requestAnimationFrame(() => panelHeading.current?.focus());
  }

  /** After a successful action, follow the server to the new current step. */
  function advance(next: SessionMeResponse | null, text: string) {
    if (!next) return;
    const nextJourney = buildJourney(next);
    userSelected.current = false;
    setFlash(text);
    setSelected(nextJourney.currentStepId ?? selected);
    window.requestAnimationFrame(() => panelHeading.current?.focus());
  }

  if (session.loading) {
    return (
      <div className={styles.page} aria-busy="true">
        <p role="status" className="visually-hidden">{t("common:loading")}</p>
        <div className={`${styles.skeleton} ${styles.skeletonHeader}`} />
        <div className={styles.layout}>
          <div className={`${styles.skeleton} ${styles.skeletonRail}`} />
          <div className={`${styles.skeleton} ${styles.skeletonPanel}`} />
        </div>
      </div>
    );
  }

  if (!me || !journey) {
    return (
      <div className={styles.page}>
        <Alert tone="error" title={session.offline ? t("dashboard:offlineTitle") : t("common:integrationGapTitle")}>
          <p>{session.offline ? t("dashboard:offlineBody") : t("common:serviceUnavailable")}</p>
        </Alert>
        <div>
          <Button variant="secondary" loading={session.refreshing} onClick={() => void session.reload()}>
            {t("common:tryAgain")}
          </Button>
        </div>
      </div>
    );
  }

  const step = journey.steps.find((s) => s.id === selected) ?? journey.steps[0];
  const index = journey.steps.indexOf(step);
  const previous = journey.steps[index - 1] ?? null;
  const following = journey.steps[index + 1] ?? null;
  const test = testAccountState(me);
  // The summary of these two steps asks for details, so it is left out when there are none to enter.
  const noDetailsToEnter = step.fileNeeded || ((step.id === "foreign_company" || step.id === "foreign_ceo") && !step.actionable);

  return (
    <div className={styles.page}>
      <div className={styles.topBar}>
        <Link href="/dashboard" className={styles.backLink}>
          <IconArrowForward decorative className={styles.backIcon} />
          {t("verification:backDashboard")}
        </Link>
        {session.refreshing ? <span className={styles.refreshing} role="status">{t("verification:journey.refreshing")}</span> : null}
      </div>

      {session.stale ? (
        <Alert tone="warning" title={t("dashboard:staleTitle")}>
          <p>{t("dashboard:staleBody")}</p>
        </Alert>
      ) : null}

      {test ? (
        <Alert tone="info" title={`${t("dashboard:testAccount.label")}: ${t(`dashboard:testAccount.${test}`)}`}>
          <p>{t("dashboard:testAccount.body")}</p>
        </Alert>
      ) : null}

      <JourneyHeader journey={journey} />

      <div className={styles.layout}>
        <aside className={styles.rail} aria-labelledby="rail-title">
          <button
            type="button"
            className={styles.railToggle}
            aria-expanded={railOpen}
            aria-controls="journey-rail"
            onClick={() => setRailOpen((open) => !open)}
          >
            <span>
              {t("verification:journey.stepOf", { n: formatCount(index + 1, locale), total: formatCount(journey.steps.length, locale) })}
              {" · "}
              {t(`verification:journey.step.${step.id}.title`)}
            </span>
            <span className={styles.railToggleHint}>{railOpen ? t("verification:journey.hideSteps") : t("verification:journey.showSteps")}</span>
          </button>
          <div id="journey-rail" className={`${styles.railBody} ${railOpen ? styles.railOpen : ""}`}>
            <h2 id="rail-title" className={styles.railTitle}>{t("verification:journey.stepsTitle")}</h2>
            <JourneyStepper
              steps={journey.steps}
              currentId={journey.currentStepId}
              selectedId={step.id}
              onSelect={(id) => choose(id)}
              labelledBy="rail-title"
            />
          </div>
        </aside>

        <section className={styles.panel} aria-labelledby="panel-title">
          <header className={styles.panelHeader}>
            <span className={styles.panelIcon} aria-hidden="true">
              {(() => {
                const Icon = STEP_META[step.id].icon;
                return <Icon />;
              })()}
            </span>
            <div className={styles.panelHeading}>
              <p className={styles.panelIndex}>{t("verification:journey.stepOf", { n: formatCount(index + 1, locale), total: formatCount(journey.steps.length, locale) })}</p>
              <h2 id="panel-title" ref={panelHeading} tabIndex={-1} className={styles.panelTitle}>
                {t(`verification:journey.step.${step.id}.title`)}
              </h2>
            </div>
            <StateBadge state={step.state} fileNeeded={step.fileNeeded} />
          </header>
          {noDetailsToEnter ? null : (
            <p className={styles.panelSummary}>
              {t(`verification:journey.step.${step.id}.${me.accountCategory === "legal_entity_operator" ? "companySummary" : "summary"}`, {
                defaultValue: t(`verification:journey.step.${step.id}.summary`),
              })}
            </p>
          )}
          {flash ? (
            <Alert tone="success">{flash}</Alert>
          ) : null}

          <StepPanel key={step.id} me={me} step={step} journey={journey} reload={session.reload} onAdvance={advance} onGoTo={(id) => choose(id)} foreignDraft={foreignDraft} onForeignDraft={setForeignDraft} />

          <StepNav previous={previous} following={following} onView={(id) => choose(id)} />
        </section>
      </div>
      <p className={styles.participation}>{t("verification:participationNote")}</p>
    </div>
  );
}

/**
 * Changes which step is shown, nothing else. The wording says "view", and a next step that cannot be
 * done now says so, so that opening it does not look like progress.
 */
export function StepNav({ previous, following, onView }: { previous: JourneyStep | null; following: JourneyStep | null; onView: (id: StepId) => void }) {
  const { t } = useTranslation(["verification"]);
  const closed = following?.state === "locked" || following?.state === "provider_unavailable";
  return (
    <nav className={styles.stepNav} aria-label={t("verification:journey.stepNavLabel")}>
      {previous ? (
        <Button variant="tertiary" onClick={() => onView(previous.id)}>
          <IconArrowForward decorative className={styles.backIcon} />
          {t("verification:journey.viewPrevious")}
        </Button>
      ) : <span />}
      {following ? (
        <Button variant="tertiary" onClick={() => onView(following.id)}>
          <span>
            {t("verification:journey.viewNext")}
            {closed ? ` (${t(`verification:journey.state.${following.state}`)})` : null}
          </span>
          <IconArrowForward decorative className={styles.forwardIcon} />
        </Button>
      ) : null}
    </nav>
  );
}

function JourneyHeader({ journey }: { journey: Journey }) {
  const { t } = useTranslation(["verification", "dashboard"]);
  return (
    <section className={styles.header} aria-labelledby="journey-status-title">
      <div className={styles.headerText}>
        <p className={styles.headerCategory}>{t(`dashboard:category.${journey.category}`, { defaultValue: journey.category })}</p>
        <h2 id="journey-status-title" className={styles.headerTitle}>{t(`verification:journey.status.${journey.status}.title`)}</h2>
        <p className={styles.headerBody}>{t(`verification:journey.status.${journey.status}.body`)}</p>
        {journey.category === "iranian_individual" || journey.category === "non_iranian_individual" ? (
          <Link href="/account/category" className={styles.backLink}>{t("verification:categoryWrong")}</Link>
        ) : null}
      </div>
      {journey.status !== "unsupported" ? <JourneyProgress steps={journey.steps} /> : null}
    </section>
  );
}

type StepPanelProps = {
  me: SessionMeResponse;
  step: JourneyStep;
  journey: Journey;
  reload: () => Promise<SessionMeResponse | null>;
  onAdvance: (next: SessionMeResponse | null, text: string) => void;
  onGoTo: (id: StepId) => void;
  /** Lives above the steps, so that viewing another step does not lose it. */
  foreignDraft: ForeignCompanyDraft;
  onForeignDraft: (draft: ForeignCompanyDraft) => void;
};

/** Content and the single permitted action for one step. Forms appear only when actionable. */
function StepPanel({ me, step, journey, reload, onAdvance, onGoTo, foreignDraft, onForeignDraft }: StepPanelProps) {
  const { t } = useTranslation(["verification", "common"]);
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const lock = useRef(false);
  const [message, setMessage] = useState<Message | null>(null);
  const [fieldError, setFieldError] = useState<{ field: string; text: string } | null>(null);

  const [challenge, setChallenge] = useState<{ id: string; resendAt: number } | null>(null);
  const [otp, setOtp] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [birthDate, setBirthDate] = useState("");
  const [serial, setSerial] = useState("");
  const [video, setVideo] = useState<File | null>(null);
  const [videoError, setVideoError] = useState<string | undefined>(undefined);
  /** Whether `video` was recorded in the page. The panel appears after the account is read, so the browser can be asked here. */
  const [recorded, setRecorded] = useState(false);
  const [choices, setChoices] = useState(0);
  /** `held` while sending a video again is closed, `over` once that time has passed. */
  const [videoWait, setVideoWait] = useState<"held" | "over" | null>(null);
  const [canRecord] = useState(() => recordableKind() !== null);
  /** A new recording takes the place of a chosen file: its input starts empty again. */
  const [fileRound, setFileRound] = useState(0);
  const [passport, setPassport] = useState(EMPTY_PASSPORT);
  const [passportWrong, setPassportWrong] = useState<Record<string, string>>({});
  const [companyNationalId, setCompanyNationalId] = useState("");
  const [ceoNationalCode, setCeoNationalCode] = useState("");
  const [ownMobile, setOwnMobile] = useState("");
  /** Counts the refusals for want of a consent: the notice is then read again, and what was typed stays. */
  const [consentRound, setConsentRound] = useState(0);

  useEffect(() => {
    if (!challenge) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [challenge]);

  useEffect(() => {
    if (videoWait !== "held") return;
    const id = window.setTimeout(() => setVideoWait("over"), VIDEO_WAIT_MS);
    return () => window.clearTimeout(id);
  }, [videoWait]);

  // The service refused a field: the person is taken to it, once it can be used again.
  useEffect(() => {
    if (busy || !fieldError) return;
    const id = window.requestAnimationFrame(() => document.querySelector<HTMLElement>('form [aria-invalid="true"]')?.focus());
    return () => window.cancelAnimationFrame(id);
  }, [busy, fieldError]);

  function errorText(err: unknown): string {
    if (err instanceof VerificationRequestError) {
      if (err.status === 401 || err.code === "UNAUTHORIZED") void router.replace(signInPath());
      if (err.code === "IRANIAN_PATH_REQUIRED") return t(iranianNoteKey(step.id !== "passport"));
      return t(`verification:error.${err.code}`, { defaultValue: t("verification:error.default") });
    }
    return t("verification:error.default");
  }

  /** One request at a time; a second click while busy is ignored, not queued. */
  async function run(key: string, action: () => Promise<Done | null>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(key);
    setMessage(null);
    setFieldError(null);
    let done: Done | null = null;
    try {
      done = await action();
      if (done && !done.advance) setMessage({ tone: done.uncertain ? "warning" : "success", text: done.text });
    } catch (err) {
      const code = err instanceof VerificationRequestError ? err.code : "";
      if (code.startsWith("CONSENT_")) setConsentRound((n) => n + 1);
      if (err instanceof VerificationRequestError && err.field) setFieldError({ field: err.field, text: errorText(err) });
      setMessage({ tone: UNAVAILABLE_CODES.has(code) ? "warning" : "error", text: errorText(err), title: t(code === "OUTCOME_UNKNOWN" ? "verification:error.unknownTitle" : "verification:error.title") });
    } finally {
      const next = await reload();
      setBusy(null);
      lock.current = false;
      if (done?.advance) onAdvance(next, done.text);
    }
  }

  const disabled = Boolean(busy);
  /** What the provider refused to compare. Kept in memory only. */
  const refused = useRef<{ video: File; birthDate: string; serial: string } | null>(null);

  /** A form that is not complete is not sent: the person is taken to the first field that is wrong. */
  function showInvalid(form: HTMLFormElement) {
    setFieldError(null);
    setMessage({ tone: "error", text: t("verification:error.VALIDATION"), title: t("verification:error.title") });
    window.requestAnimationFrame(() => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
  }

  const feedback = message ? (
    <div aria-live="polite">
      <Alert tone={message.tone} title={message.title}>
        {message.text}
      </Alert>
    </div>
  ) : <div aria-live="polite" />;

  const correction = step.state === "correction_required" ? (
    <Alert tone="warning" title={t("verification:case.correctionTitle")}>
      <p>{t("verification:case.correctionBody")}</p>
      {step.correctionReason ? (
        <p>
          <strong>{t("verification:case.correctionReason")}:</strong> <bdi>{step.correctionReason}</bdi>
        </p>
      ) : null}
    </Alert>
  ) : null;

  const stateNote = (() => {
    switch (step.state) {
      case "provider_unavailable":
        return <Alert tone="info" title={t("verification:journey.unavailableTitle")}>{t("verification:providerNotReady")}</Alert>;
      case "technical_failure":
        return <Alert tone="warning" title={t("verification:journey.retryTitle")}>{t(`verification:journey.step.${step.id}.retry`, { defaultValue: t("verification:journey.retryBody") })}</Alert>;
      case "awaiting_review":
        return <Alert tone="info" title={t("verification:case.underReviewTitle")}>{t("verification:case.underReviewBody")}</Alert>;
      case "approved":
        return <Alert tone="success" title={t("verification:case.approvedTitle")}>{t("verification:case.approvedBody")}</Alert>;
      case "rejected":
        return <Alert tone="error" title={t("verification:case.rejectedTitle")}>{t("verification:case.rejectedBody")}</Alert>;
      case "locked":
        return <p className={styles.muted}>{t(`verification:journey.step.${step.id}.locked`, { defaultValue: t("verification:journey.lockedBody") })}</p>;
      case "support_handled":
        return <Alert tone="info">{t("verification:journey.supportHandled")}</Alert>;
      case "needs_support":
        return <Alert tone="warning" title={t("verification:journey.needsSupportTitle")}>{t(`verification:journey.step.${step.id}.needsSupport`, { defaultValue: t("verification:journey.needsSupportBody") })}</Alert>;
      case "in_progress":
        return step.id === "ceo" ? <Alert tone="info">{t("verification:journey.step.ceo.waiting")}</Alert> : null;
      case "complete":
        return (
          <p className={styles.done}>
            <IconCheck decorative />
            {t(`verification:journey.step.${step.id}.done`)}
          </p>
        );
      default:
        return null;
    }
  })();

  const prep = step.actionable ? <Preparation id={step.id} /> : null;

  // Registration: facts only.
  if (step.id === "registration") {
    return (
      <div className={styles.panelBody}>
        <ul className={styles.factList}>
          <li><StateBadge state={me.emailVerified ? "complete" : "in_progress"} /> {t("verification:journey.emailVerified")}</li>
          <li><StateBadge state={me.passwordSet ? "complete" : "in_progress"} /> {t("verification:journey.passwordSet")}</li>
        </ul>
      </div>
    );
  }

  if (step.id === "review" || step.id === "identity_review" || step.id === "mobile_review") {
    const correctionTarget = journey.steps.find((s) => s.state === "correction_required" && s.actionable && s.id !== step.id);
    return (
      <div className={styles.panelBody}>
        {stateNote}
        {step.state === "approved" && step.id === "review" ? (
          <Link href="/account/undertaking" className={styles.backLink}>{t("verification:case.undertakingLink")}</Link>
        ) : null}
        {correction}
        {correctionTarget ? (
          <div>
            <Button onClick={() => onGoTo(correctionTarget.id)}>{t("verification:journey.action.correct")}</Button>
          </div>
        ) : null}
      </div>
    );
  }

  if (step.id === "ownership") {
    // The representative of a company gives their own number; a person's was recorded at registration.
    const givesNumber = me.accountCategory === "legal_entity_operator";
    const onOwnership = () => {
      if (givesNumber && !/^09\d{9}$/.test(ownMobile)) {
        setFieldError({ field: "mobile", text: t("verification:ownership.mobileInvalid") });
        return;
      }
      void run("ownership", async () => {
        const result = await startMobileOwnershipMatch(givesNumber ? ownMobile : undefined);
        return {
          text: t(`verification:ownership.${givesNumber && result.ownershipMatchStatus === "mismatched" ? "companyMismatched" : result.ownershipMatchStatus}`, {
            defaultValue: t("verification:ownership.indeterminate"),
          }),
          advance: result.ownershipMatchStatus === "matched",
          uncertain: result.ownershipMatchStatus !== "matched",
        };
      });
    };
    return (
      <div className={styles.panelBody}>
        {me.mobile.recorded ? (
          <p className={styles.fact}>
            <span>{t("verification:ownership.mobile")}</span>
            <bdi dir="ltr" className={styles.ltr}>{me.mobile.e164Masked}</bdi>
          </p>
        ) : null}
        {stateNote}
        {givesNumber ? null : prep}
        {feedback}
        {step.actionable ? (
          <ConsentGate kind="identity_video" round={consentRound}>
            {givesNumber ? (
              <div className={styles.form}>
                <TextField
                  id="own-mobile"
                  label={t("verification:ownership.companyMobile")}
                  helpText={t("verification:ownership.companyMobileHelp")}
                  value={ownMobile}
                  onChange={(e) => setOwnMobile(toAsciiDigits(e.target.value, 11))}
                  inputMode="numeric"
                  maxLength={11}
                  autoComplete="tel-national"
                  required
                  isolateLtr
                  disabled={disabled}
                  error={fieldError?.field === "mobile" ? fieldError.text : undefined}
                />
              </div>
            ) : null}
            <div className={styles.actions}>
              <Button loading={busy === "ownership"} disabled={disabled} onClick={onOwnership}>
                {step.state === "technical_failure" ? <IconRefresh decorative /> : null}
                {step.state === "technical_failure" ? t("verification:journey.action.retry") : t("verification:ownership.start")}
              </Button>
            </div>
          </ConsentGate>
        ) : null}
      </div>
    );
  }

  if (step.id === "possession") {
    const resendWait = challenge ? Math.max(0, Math.ceil((challenge.resendAt - now) / 1000)) : 0;
    const onSendCode = () =>
      run("send", async () => {
        const result = await startMobilePossession();
        if (result.alreadyVerified) return { text: t("verification:possession.verified"), advance: true };
        setChallenge({ id: result.challengeId, resendAt: Date.parse(result.resendAvailableAt) });
        setOtp("");
        // Not known whether the message went out: neither "sent" nor "failed" would be true.
        const uncertain = result.sendOutcome === "unknown";
        return { text: t(uncertain ? "verification:possession.sentUnknown" : "verification:possession.sent"), advance: false, uncertain };
      });
    const onVerifyCode = (event: FormEvent) => {
      event.preventDefault();
      if (!challenge || otp.length !== OTP_DIGIT_COUNT) return;
      void run("verify", async () => {
        await completeMobilePossession(challenge.id, otp);
        setChallenge(null);
        setOtp("");
        return { text: t("verification:possession.verified"), advance: true };
      });
    };
    return (
      <div className={styles.panelBody}>
        {me.mobile.recorded ? (
          <p className={styles.fact}>
            <span>{t("verification:ownership.mobile")}</span>
            <bdi dir="ltr" className={styles.ltr}>{me.mobile.e164Masked}</bdi>
          </p>
        ) : null}
        {stateNote}
        {!challenge ? prep : null}
        {feedback}
        {step.actionable ? (
          challenge ? (
            <form onSubmit={onVerifyCode} className={styles.form} noValidate>
              <OtpField
                id="sms-code"
                label={t("verification:possession.codeLabel")}
                helpText={t("verification:possession.codeHelp")}
                value={otp}
                onChange={setOtp}
                required
                disabled={disabled}
              />
              <div className={styles.actions}>
                <Button type="submit" loading={busy === "verify"} disabled={disabled || otp.length !== OTP_DIGIT_COUNT}>
                  {t("verification:possession.verify")}
                </Button>
                <Button variant="tertiary" disabled={disabled || resendWait > 0} onClick={onSendCode}>
                  {resendWait > 0
                    ? t("verification:journey.resendIn", { seconds: resendWait.toLocaleString(router.locale) })
                    : t("verification:possession.resend")}
                </Button>
              </div>
            </form>
          ) : (
            <div className={styles.actions}>
              <Button loading={busy === "send"} disabled={disabled} onClick={onSendCode}>
                {t("verification:possession.send")}
              </Button>
            </div>
          )
        ) : null}
      </div>
    );
  }

  if (step.id === "visual") {
    const onVideo = (file: File | null, fromCamera = false) => {
      setVideoError(undefined);
      setRecorded(fromCamera);
      if (fromCamera) setFileRound((round) => round + 1);
      else if (file) setChoices((count) => count + 1);
      if (file && file.size > VIDEO_MAX_BYTES) {
        setVideo(null);
        setVideoError(t("verification:visual.videoTooLarge"));
        return;
      }
      setVideo(file);
    };
    const onVisual = (event: FormEvent) => {
      event.preventDefault();
      if (videoWait === "held") return;
      if (!video) {
        setVideoError(t("verification:error.VIDEO_INVALID"));
        return;
      }
      if (!isoToParts(birthDate)) {
        setFieldError({ field: "birthDate", text: t("verification:visual.birthDateInvalid") });
        return;
      }
      // Each question may be charged, and the provider already refused exactly these details.
      if (refused.current && refused.current.video === video && refused.current.birthDate === birthDate && refused.current.serial === serial.trim()) {
        setMessage({ tone: "warning", text: t("verification:error.VISUAL_KYC_NOT_COMPARED"), title: t("verification:error.title") });
        return;
      }
      setVideoWait(null);
      void run("visual", async () => {
        // Finnotech and the national card use the Jalali yyyy/mm/dd form.
        // The field holds an ISO date in either calendar; the provider contract takes Jalali yyyy/mm/dd.
        await submitVisualKyc({ video, birthDate: isoToJalaliText(birthDate), serialNumber: serial.trim() }).catch((err: unknown) => {
          if (err instanceof VerificationRequestError && err.code === "VISUAL_KYC_NOT_COMPARED") refused.current = { video, birthDate, serial: serial.trim() };
          if (err instanceof VerificationRequestError && err.code === "OUTCOME_UNKNOWN") setVideoWait("held");
          throw err;
        });
        setVideo(null);
        return { text: t("verification:journey.submittedForReview"), advance: true };
      });
    };
    return (
      <div className={styles.panelBody}>
        {correction}
        {step.state === "correction_required" ? null : stateNote}
        {prep}
        {feedback}
        {step.actionable ? (
          <ConsentGate kind="identity_video" round={consentRound}>
            <form onSubmit={onVisual} className={styles.form} noValidate>
              <DateField
                id="birth-date"
                label={t("verification:visual.birthDate")}
                helpText={t("verification:visual.birthDateHelp")}
                value={birthDate}
                onChange={setBirthDate}
                locale={router.locale ?? "fa"}
                labels={dateFieldLabels(t)}
                max={todayIso()}
                required
                disabled={disabled}
                error={fieldError?.field === "birthDate" ? fieldError.text : undefined}
              />
              <TextField
                id="card-serial"
                label={t("verification:visual.serial")}
                helpText={t("verification:visual.serialHelp")}
                value={serial}
                onChange={(e) => setSerial(e.target.value)}
                autoComplete="off"
                required
                isolateLtr
                disabled={disabled}
                error={fieldError?.field === "serialNumber" ? fieldError.text : undefined}
              />
              {canRecord ? (
                <SelfieRecorder file={recorded ? video : null} onRecorded={(file) => onVideo(file, true)} locale={router.locale ?? "fa"} disabled={disabled} choices={choices} />
              ) : null}
              <FileField
                key={fileRound}
                id="selfie-video"
                accept="video/mp4,video/webm"
                capture="user"
                label={t(canRecord ? "verification:camera.file" : "verification:visual.video")}
                labels={fileFieldLabels(t)}
                file={recorded ? null : video}
                helpText={t("verification:visual.videoHelp")}
                onChange={(file) => onVideo(file)}
                required={!canRecord}
                disabled={disabled}
                error={videoError}
              />
              {video && !recorded ? (
                <p className={styles.fileChosen} role="status">
                  <IconCheck decorative />
                  {t("verification:journey.videoReady", {
                    size: Math.max(0.1, video.size / (1024 * 1024)).toLocaleString(router.locale, { maximumFractionDigits: 1 }),
                  })}
                </p>
              ) : null}
              <p className={styles.privacy}>{t("verification:visual.privacy")}</p>
              {/* Always there, so that a screen reader also hears the end of the waiting. */}
              <p id="video-wait" role="status" className={videoWait ? styles.privacy : "visually-hidden"}>
                {videoWait ? t(videoWait === "held" ? "verification:visual.held" : "verification:visual.heldOver") : null}
              </p>
              <div className={styles.actions}>
                <Button type="submit" loading={busy === "visual"} disabled={disabled || videoWait === "held"} aria-describedby={videoWait ? "video-wait" : undefined}>
                  {step.state === "correction_required" ? t("verification:journey.resubmit") : t("verification:visual.submit")}
                </Button>
              </div>
            </form>
          </ConsentGate>
        ) : null}
      </div>
    );
  }

  if (step.id === "passport") {
    const onPassport = (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (busy) return;
      const wrong = passportErrors(passport, t);
      setPassportWrong(wrong);
      if (Object.keys(wrong).length > 0) return showInvalid(event.currentTarget);
      void run("passport", async () => {
        await submitPassport(passportSubmission(passport));
        return { text: t("verification:journey.submittedForReview"), advance: true };
      });
    };
    const underReview = me.passportRecorded && me.verificationCases.some((c) => c.caseKind === "non_iranian_identity" && c.status === "under_review");
    if (underReview && me.passportImage) {
      return (
        <div className={styles.panelBody}>
          <p className={styles.done}><IconCheck decorative />{t("verification:journey.step.passport.done")}</p>
          {feedback}
          <EvidenceFile
            id="file-passport"
            label={t("verification:passport.image")}
            state={me.passportImage}
            uploadsOpen={Boolean(me.uploadsOpen)}
            consent="passport"
            send={submitPassportImage}
            busy={busy}
            run={run}
            consentRound={consentRound}
          />
        </div>
      );
    }
    return (
      <div className={styles.panelBody}>
        {correction}
        {step.state === "correction_required" ? null : stateNote}
        {prep}
        {feedback}
        {step.actionable ? (
          <ConsentGate kind="passport" round={consentRound}>
            <form onSubmit={onPassport} className={`${styles.form} ${styles.passportForm}`} noValidate>
              <PassportFields
                values={passport}
                onChange={(part) => setPassport((current) => ({ ...current, ...part }))}
                errorOf={(field) => passportWrong[field] ?? (fieldError?.field === field ? fieldError.text : undefined)}
                disabled={disabled}
              />
              <div className={styles.actions}>
                <Button type="submit" loading={busy === "passport"} disabled={disabled}>
                  {step.state === "correction_required" ? t("verification:journey.resubmit") : t("verification:passport.submit")}
                </Button>
              </div>
            </form>
          </ConsentGate>
        ) : null}
      </div>
    );
  }

  // Once the details are sent, only a file is missing: the list for the details is no longer of use.
  const foreignPrep = step.id === "foreign_authority" || !me.foreignCompany?.submitted || step.state === "correction_required" ? prep : null;
  if (me.foreignCompany && (step.id === "foreign_company" || step.id === "foreign_ceo" || step.id === "foreign_authority")) {
    return (
      <ForeignCompanyPanel
        me={me}
        view={me.foreignCompany}
        step={{ ...step, id: step.id }}
        draft={foreignDraft}
        onDraft={onForeignDraft}
        onGoTo={onGoTo}
        busy={busy}
        run={run}
        fieldError={fieldError}
        consentRound={consentRound}
        onInvalid={showInvalid}
        notes={<>{correction}{step.state === "correction_required" ? null : stateNote}{foreignPrep}</>}
        feedback={feedback}
      />
    );
  }

  // Corporate steps share one submission that checks company, CEO and authority together.
  const onCompany = (event: FormEvent) => {
    event.preventDefault();
    void run("company", async () => {
      const result = await submitCompanyVerification({
        companyNationalId: companyNationalId.trim(),
        ceoNationalCode: ceoNationalCode.trim(),
      });
      if (result.temporarilyUnavailable) {
        throw new VerificationRequestError(503, "KYB_TEMPORARILY_UNAVAILABLE", "KYB temporarily unavailable");
      }
      const waiting = result.servicesNotAvailable ?? [];
      if (waiting.length > 0) {
        const checks = waiting.map((key) => t(`verification:company.check.${key}`));
        return { text: t("verification:company.submittedPartly", { checks: checks.join(t("verification:company.checkSeparator")) }), advance: false, uncertain: true };
      }
      return { text: t("verification:company.submitted"), advance: true };
    });
  };
  return (
    <div className={styles.panelBody}>
      {correction}
      {step.state === "correction_required" ? null : stateNote}
      {prep}
      {step.actionable ? <Alert tone="info">{t("verification:journey.corporateTogether")}</Alert> : null}
      {feedback}
      {step.actionable ? (
        <ConsentGate kind="company_documents" round={consentRound}>
          <form onSubmit={onCompany} className={styles.form} noValidate>
            <TextField
              id="company-national-id"
              label={t("verification:company.nationalId")}
              helpText={t("verification:company.nationalIdHelp")}
              value={companyNationalId}
              onChange={(e) => setCompanyNationalId(toAsciiDigits(e.target.value, 11))}
              inputMode="numeric"
              maxLength={11}
              autoComplete="off"
              required
              isolateLtr
              disabled={disabled}
              error={fieldError?.field === "companyNationalId" ? fieldError.text : undefined}
            />
            <TextField
              id="ceo-national-code"
              label={t("verification:company.ceoNationalCode")}
              helpText={t("verification:company.ceoNationalCodeHelp")}
              value={ceoNationalCode}
              onChange={(e) => setCeoNationalCode(toAsciiDigits(e.target.value, 10))}
              inputMode="numeric"
              maxLength={10}
              autoComplete="off"
              required
              isolateLtr
              disabled={disabled}
              error={fieldError?.field === "ceoNationalCode" ? fieldError.text : undefined}
            />
            <p className={styles.privacy}>{t("verification:company.privacy")}</p>
            <div className={styles.actions}>
              <Button type="submit" loading={busy === "company"} disabled={disabled}>
                {step.state === "correction_required" ? t("verification:journey.resubmit") : t("verification:company.submit")}
              </Button>
            </div>
          </form>
        </ConsentGate>
      ) : null}
    </div>
  );
}
