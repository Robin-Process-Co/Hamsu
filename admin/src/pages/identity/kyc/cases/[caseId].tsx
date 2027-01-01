import Head from "next/head";
import { useRouter } from "next/router";
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AdminShell } from "../../../../components/AdminShell";
import { Button } from "../../../../components/ui/Button";
import { TextArea } from "../../../../components/ui/Field";
import { Beside, Folder, Sheet, SheetBody, Strip, Term, Terms } from "../../../../components/ui/Sheet";
import { Status, type StatusTone } from "../../../../components/ui/Status";
import { StatusBanner } from "../../../../components/ui/StatusBanner";
import { TabPanel, Tabs } from "../../../../components/ui/Tabs";
import { AUTHORITY_STATUS_LABELS } from "../../../../lib/admin-labels";
import {
  KYC_ACTION_LABELS,
  KYC_CHECK_LABELS,
  KYC_EVENT_LABELS,
  KYC_KIND_LABELS,
  KYC_RESULT_LABELS,
  KYC_STATUS_LABELS,
  LIFE_STATUS_LABELS,
  TWO_APPROVER_KINDS,
  formatAdminTs,
  label,
  providerScore,
  providerText,
} from "../../../../lib/kyc-labels";
import { currentHold, readUnauthenticated, refreshHeldPage, sendAdminCommand, useCommandHold, useHoldRefresh, useKeepsTypedText } from "../../../../lib/admin-command";
import { refusalMessage } from "../../../../lib/command-outcome";
import { formatSince } from "../../../../lib/admin-date";
import { usePageTab } from "../../../../lib/use-page-tab";
import styles from "../../../../components/identity/KycCase.module.css";

const TAB_IDS = ["checks", "history"] as const;

type CaseDetail = {
  verificationCaseId: string;
  caseKind: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  decisionReason: string | null;
  /** Listed as a test account now or before (D-362): nothing about it is sent to a provider. */
  syntheticTest?: boolean;
  applicant: {
    userAccountId: string | null;
    accountCategory: string | null;
    name: string | null;
    emailMasked: string;
  };
  representative: { authority: string | null; identityEvidenceAt: string | null; companyRejected: boolean } | null;
  firstApproval?: { actorId: string; decidedAt: string; byViewer: boolean } | null;
  /** The viewer is the Super Admin and one person is enough (D-352). */
  approvesAlone?: boolean;
  checks: Array<{
    checkPurpose: string;
    providerOperation: string | null;
    result: string;
    recordedAt: string;
    visual: {
      faceVerification: string;
      liveness: string;
      speechSimilarity: string | null;
      printLiveness: string | null;
      replayLiveness: string | null;
    } | null;
    kyb: {
      companyTitle: string | null;
      registrationNo: string | null;
      registrationStatus: string | null;
      registrationDate: string | null;
      subjectListed: boolean | null;
      subjectRoles: string[];
      signatureCategories: string[];
      newspaperDate: string | null;
    } | null;
    /** What the registry says about the person (D-344); null for every other check. */
    inquiry?: { registryName: string | null; recordedName: string | null; lifeStatus: string | null } | null;
  }>;
  history: Array<{
    action: string;
    outcome: string | null;
    reason: string;
    actorId: string;
    previousStatus: string | null;
    newStatus: string | null;
    soleApproval: boolean | null;
    decidedAt: string;
  }>;
};

type Capabilities = { queueAccess: boolean; preliminaryReview: boolean; finalDecision: boolean };

const ERROR_TEXT: Record<string, string> = {
  CASE_ALREADY_DECIDED: "این پرونده قبلاً تصمیم‌گیری شده است.",
  SECOND_APPROVER_REQUIRED: "تأیید نخست را خود شما داده‌اید. تأیید دوم را باید بازبین دیگری بدهد.",
  REPRESENTATIVE_IDENTITY_MISSING: "مدیرعامل هنوز هویت خودش را در این حساب ثابت نکرده است. پرونده را برای اصلاح برگردانید.",
  REPRESENTATIVE_NOT_ACTIVE: "این پرونده نمایندهٔ فعالی ندارد.",
  NEW_VIDEO_NOT_POSSIBLE: "ویدئوی تازه خواسته نشد. یا ویدئویی ثبت نشده، یا دربارهٔ نماینده پیش‌تر تصمیم گرفته شده است.",
  IDENTITY_NOT_CONFIRMED: "کد ملی و تاریخ تولد این شخص با استعلام هویت تأیید نشده است و پرونده تأیید نشد. استعلام را تکرار کنید یا پرونده را برای اصلاح برگردانید.",
  IDENTITY_INQUIRY_NOT_POSSIBLE: "استعلام تکرار نشد. یا نتیجهٔ آن پیش‌تر «مطابق» شده، یا تاریخ تولدی برای کد ملی فعلی ثبت نشده است. در حالت دوم از متقاضی ویدئوی تازه بخواهید.",
  SUBMISSION_IN_PROGRESS: "استعلام دیگری برای همین شخص در جریان است. تا پنج دقیقه صبر کنید و پرونده را دوباره بخوانید.",
  TOO_MANY_ATTEMPTS: "سقف استعلام روزانهٔ این شخص پر شده است و چیزی پرسیده نشد. حدود ۲۴ ساعت بعد دوباره تلاش کنید.",
  IDENTITY_TEST_CLOSED: "احراز هویت روی این سرور برای این حساب باز نیست و چیزی پرسیده نشد.",
  IDENTITY_TEST_USED: "این استعلام در همین نوبت یک بار پرسیده شده است و دوباره پرسیده نشد. تکرار آن تأیید و نوبت تازه می‌خواهد.",
  PROVIDER_NOT_ENABLED: "سرویس استعلام هویت فعال نیست و چیزی پرسیده نشد.",
  AUTHORITY_NOT_APPROVED: "فقط پروندهٔ تأییدشدهٔ اختیار امضا دوباره بررسی می‌شود.",
  REPRESENTATIVE_CONDITIONS_MISSING: "نماینده فعال نشد. یا دربارهٔ او پیش‌تر تصمیم گرفته شده، یا یکی از تأییدها یا مدرک هویت خودش موجود نیست، یا مدرک تازه‌تری رسیده است. امتیازها را دوباره ببینید.",
  CASE_NOT_SUBMITTED: "فقط پرونده‌ای که در وضعیت «در بررسی» است قابل اقدام است.",
  TRADING_PARTY_ALREADY_EXISTS: "این شناسهٔ ملی پیش‌تر برای پروندهٔ دیگری تأیید شده است. این پرونده تأیید نمی‌شود؛ نمایندهٔ جدید باید از مسیر احراز نمایندگی اقدام کند.",
  PARTY_IDENTITY_NOT_VERIFIABLE: "پاسخ معتبر مرجع برای شناسهٔ ملی ایرانی در این پرونده ثبت نشده است؛ تأیید ممکن نیست.",
  OPERATOR_TOKEN_INVALID: "نشست شما معتبر نیست. دوباره وارد شوید.",
  OPERATOR_MISMATCH: "درخواست با هویت حساب شما مطابقت ندارد و انجام نشد.",
  OPERATOR_TOKEN_REPLAYED: "این درخواست قبلاً ارسال شده است. صفحه را تازه کنید.",
  SIGNING_KEYS_STALE: "انجام عملیات‌های مدیریتی موقتاً ممکن نیست. با مدیر سامانه تماس بگیرید.",
  COMMAND_CLIENT_REJECTED: "درخواست از سرویس مجاز ارسال نشده است.",
  KYC_COMMAND_UNAVAILABLE: "ارتباط با سرویس هویت فعلاً برقرار نیست. تغییری اعمال نشد.",
  COMMAND_OUTCOME_UNKNOWN: "پاسخ سرویس هویت دریافت نشد و ممکن است اقدام انجام شده باشد. پیش از تکرار، وضعیت پرونده را بررسی کنید.",
  IDENTITY_READ_UNAVAILABLE: "خواندن پرونده ممکن نشد. تغییری اعمال نشد.",
  NOT_FOUND: "پرونده پیدا نشد.",
  FORBIDDEN: "مجوز این اقدام موجود نیست.",
  VALIDATION: "دلیل را وارد کنید (حداکثر ۲۰۰۰ نویسه).",
};

export default function KycCasePage() {
  const router = useRouter();
  const caseId = typeof router.query.caseId === "string" ? router.query.caseId : "";
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Apart from `error`: a failed read must not replace what is known about a command. */
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [denied, setDenied] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = usePageTab(TAB_IDS, "checks");
  const [confirming, setConfirming] = useState<"approved" | "rejected" | "correction" | "representative" | "inquiry" | null>(null);

  // Applicant evidence is not shown without a session; the typed reason stays.
  const hold = useCommandHold();
  const signedOut = hold.phase === "signed_out";

  /** Only the latest read counts: an older one may show the case from before a decision. */
  const latest = useRef(0);
  const decisionHeading = useRef<HTMLHeadingElement>(null);
  /** True only when the case itself was received; a refusal does not show what became of a decision. */
  const load = useCallback(async (): Promise<boolean> => {
    if (!caseId) return true;
    const read = ++latest.current;
    setLoadError(null);
    /** A case that cannot be read is hidden. After a new sign-in the held form stays: it cannot send. */
    const hideUnknownCase = () => {
      if (currentHold().phase !== "stale") setDetail(null);
    };
    try {
      const res = await fetch(`/api/identity/kyc/cases/${encodeURIComponent(caseId)}`);
      const body = await res.json().catch(() => ({}));
      if (read !== latest.current) return false;
      if (res.status === 401) {
        readUnauthenticated();
        return false;
      }
      if (res.status === 403) {
        setDenied(true);
        setDetail(null);
        setReason("");
        return false;
      }
      if (res.status === 404 || res.status === 400) {
        setNotFound(true);
        return false;
      }
      if (!res.ok) {
        hideUnknownCase();
        setLoadError(`خواندن پرونده ممکن نشد (${res.status}).`);
        return false;
      }
      setDenied(false);
      setNotFound(false);
      setDetail(body.case);
      setCaps(body.capabilities);
      if (!body.capabilities?.finalDecision && !body.capabilities?.preliminaryReview) setReason("");
      return true;
    } catch {
      if (read !== latest.current) return false;
      hideUnknownCase();
      setLoadError("خواندن پرونده ممکن نشد.");
      return false;
    }
  }, [caseId]);
  useHoldRefresh(load);
  useKeepsTypedText(reason !== "");

  useEffect(() => {
    void load();
  }, [load]);

  /** After any refusal the case is read again, so a repeat acts on its present state. */
  async function act(path: string, payload: Record<string, unknown>, success: string | ((body: Record<string, unknown>) => Notice)) {
    setBusy(true);
    setError(null);
    setNotice(null);
    const reply = await sendAdminCommand(`/api/identity/kyc/cases/${encodeURIComponent(caseId)}/${path}`, payload);
    setBusy(false);
    if (reply.kind === "busy") {
      setError(reply.message); // a command of another page is on its way: nothing was sent here
      return;
    }
    setConfirming(null);
    if (reply.kind === "held") {
      setError(reply.message || null);
      return;
    }
    if (reply.kind === "refused") {
      setError(reply.message ?? ERROR_TEXT[reply.code ?? ""] ?? refusalMessage(reply.status) ?? `درخواست پذیرفته نشد (${reply.status}).`);
      await load();
      return;
    }
    setNotice(
      reply.body.outcome === "awaiting_second_approval" ? { tone: "success", text: "تأیید نخست ثبت شد. پرونده منتظر تأیید بازبین دیگری است." }
        : typeof success === "string" ? { tone: "success", text: success } : success(reply.body),
    );
    setReason("");
    await load();
  }

  const actionable = detail?.status === "under_review";
  const step = detail && caps?.finalDecision ? representativeStep(detail) : null;
  // A company is approved by two different reviewers, or by the Super Admin alone.
  const alone = detail?.approvesAlone === true;
  const first = detail?.firstApproval ?? null;
  const opensSecond = Boolean(detail && TWO_APPROVER_KINDS.has(detail.caseKind) && !first && !alone);
  const inquiry = detail ? inquiryState(detail) : null;
  const canRepeat = inquiry?.open === true && caps?.finalDecision === true;
  const repeatInquiry = canRepeat ? (
    <Button variant="secondary" disabled={busy || !reason.trim() || reason.trim().length > 2000} onClick={() => setConfirming("inquiry")}>
      تکرار استعلام هویت
    </Button>
  ) : null;
  const repeatQuestion = canRepeat && confirming === "inquiry" ? (
    <StatusBanner tone="warning">
      کد ملی و تاریخ تولد این شخص دوباره از سرویس هویت پرسیده می‌شود. هر استعلام ممکن است هزینه داشته باشد و پاسخ تا یک دقیقه طول می‌کشد. این کار پرونده را تأیید یا رد نمی‌کند و دلیل در سابقهٔ پرونده می‌ماند.
      {first ? " تأیید نخستی که ثبت شده است کنار می‌رود و باید دوباره داده شود." : null}
      <span className={styles.confirm}>
        <Button variant="secondary" disabled={busy} onClick={() => act("repeat-identity-inquiry", { reason }, inquiryNotice)}>
          {busy ? "در حال استعلام…" : "ارسال استعلام"}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => setConfirming(null)}>
          انصراف
        </Button>
      </span>
    </StatusBanner>
  ) : null;
  const mayDecide = Boolean(caps?.finalDecision || caps?.preliminaryReview);
  const reasonOk = reason.trim().length > 0 && reason.trim().length <= 2000;

  return (
    <>
      <Head>
        <title>پرونده احراز · همسو ادمین</title>
      </Head>
      <AdminShell title={detail && !signedOut ? detail.applicant.name || "متقاضی بدون نام" : "پروندهٔ احراز هویت"}>
        {denied ? <StatusBanner tone="error">مجوز مشاهده این پرونده موجود نیست.</StatusBanner> : null}
        {notFound ? <StatusBanner tone="error">پرونده پیدا نشد.</StatusBanner> : null}
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        {notice ? <StatusBanner tone={notice.tone}>{notice.text}</StatusBanner> : null}
        {loadError ? (
          <>
            <StatusBanner tone="error">{loadError}</StatusBanner>
            <div>
              <Button variant="secondary" onClick={() => void (hold.phase === "none" ? load() : refreshHeldPage())}>خواندن دوبارهٔ پرونده</Button>
            </div>
          </>
        ) : null}
        {detail ? (
          <div className={styles.case}>
            {signedOut ? null : (
              <div>
                <Strip>
                  <Term label="وضعیت"><Status tone={STATUS_TONES[detail.status] ?? "unsure"}>{label(KYC_STATUS_LABELS, detail.status)}</Status></Term>
                  <Term label="نوع پرونده">{label(KYC_KIND_LABELS, detail.caseKind)}</Term>
                  <Term label="نوع حساب">{detail.syntheticTest ? "حساب آزمایشی" : null}</Term>
                  <Term label="ایمیل متقاضی" code>{detail.applicant.emailMasked.split("@").map((part, n) => <Fragment key={n}>{n ? <>@<wbr /></> : null}{part}</Fragment>)}</Term>
                  <Term label="آخرین تغییر">{formatSince(detail.updatedAt)}<span className={styles.exact}>{formatAdminTs(detail.updatedAt)}</span></Term>
                  {detail.representative ? (
                    <>
                      <Term label="نمایندگی">{label(AUTHORITY_STATUS_LABELS, detail.representative.authority)}</Term>
                      <Term label="مدرک هویت مدیرعامل">{detail.representative.identityEvidenceAt ? formatAdminTs(detail.representative.identityEvidenceAt) : "ثبت نشده"}</Term>
                    </>
                  ) : null}
                  <Term label="آخرین دلیل ثبت‌شده" wide>{detail.decisionReason}</Term>
                </Strip>
                <p className={styles.number}>شناسهٔ پرونده <bdi dir="ltr">{detail.verificationCaseId}</bdi></p>
              </div>
            )}
            <Beside
              jump={!signedOut && mayDecide && (actionable || step) ? { label: "رفتن به اقدام بازبین", to: decisionHeading } : null}
              aside={mayDecide ? (
                <Sheet title="اقدام بازبین" headingRef={decisionHeading}>
                  <SheetBody>
                    {first && (actionable || step) ? (
                      <StatusBanner tone="info">
                        {first.byViewer && alone
                          ? "تأیید نخست را شما ثبت کرده‌اید و تأیید شما به‌تنهایی کافی است. برای نهایی شدن، دوباره تأیید کنید."
                          : first.byViewer
                          ? "تأیید نخست را شما ثبت کرده‌اید. تأیید دوم را باید بازبین دیگری بدهد."
                          : "تأیید نخست ثبت شده است و تأیید بازبین دوم مانده است."}
                      </StatusBanner>
                    ) : null}
                    {inquiry && (actionable || step) ? <StatusBanner tone="warning">{inquiry.text}</StatusBanner> : null}
                    {step ? (
                      <>
                        <p className={styles.text}>{step.text}</p>
                        <TextArea
                          label="دلیل"
                          hint={step.reasonHint}
                          value={reason}
                          maxLength={2000}
                          rows={3}
                          onChange={(e) => setReason(e.target.value)}
                        />
                        <div className={styles.actions}>
                          <Button variant={step.variant} disabled={busy || !reasonOk || step.blocked === true || (step.twoApprovers === true && first?.byViewer === true && !alone)} onClick={() => setConfirming("representative")}>
                            {step.button}
                          </Button>
                          {repeatInquiry}
                        </div>
                        {repeatQuestion}
                        {confirming === "representative" ? (
                          <StatusBanner tone="warning">
                            {step.confirm}
                            <span className={styles.confirm}>
                              <Button variant={step.variant} disabled={busy} onClick={() => act(step.path, { reason, ...step.payload }, step.done)}>
                                {step.confirmButton}
                              </Button>
                              <Button variant="ghost" disabled={busy} onClick={() => setConfirming(null)}>
                                انصراف
                              </Button>
                            </span>
                          </StatusBanner>
                        ) : null}
                      </>
                    ) : !actionable ? (
                      <p className={styles.text}>
                        این پرونده در وضعیت «{label(KYC_STATUS_LABELS, detail.status)}» است و اقدامی برای آن باز نیست.
                      </p>
                    ) : (
                      <>
                        <TextArea
                          label="دلیل"
                          hint="متقاضی این متن را می‌بیند و در سابقهٔ پرونده می‌ماند. دکمه‌ها پس از نوشتن دلیل فعال می‌شوند."
                          value={reason}
                          maxLength={2000}
                          rows={5}
                          onChange={(e) => setReason(e.target.value)}
                        />
                        <div className={styles.actions}>
                          {caps?.finalDecision ? (
                            <Button
                              variant="primary"
                              disabled={busy || !reasonOk || inquiry?.open === true || (first?.byViewer === true && !alone)}
                              onClick={() => setConfirming("approved")}
                            >
                              {opensSecond ? "ثبت تأیید نخست" : "تأیید نهایی"}
                            </Button>
                          ) : null}
                          {caps?.preliminaryReview ? (
                            <Button variant="secondary" disabled={busy || !reasonOk} onClick={() => setConfirming("correction")}>
                              درخواست اصلاح از متقاضی
                            </Button>
                          ) : null}
                          {repeatInquiry}
                          {caps?.finalDecision ? (
                            <Button variant="danger" disabled={busy || !reasonOk} onClick={() => setConfirming("rejected")}>
                              رد نهایی
                            </Button>
                          ) : null}
                        </div>
                        {confirming === "correction" ? (
                          <StatusBanner tone="info">
                            پرونده برای اصلاح به متقاضی برمی‌گردد و دلیل به او نمایش داده می‌شود. این تصمیم نهایی نیست.
                            <span className={styles.confirm}>
                              <Button
                                variant="secondary"
                                disabled={busy}
                                onClick={() =>
                                  act("request-missing-information", { reason }, "درخواست اصلاح ثبت شد.")
                                }
                              >
                                ارسال درخواست
                              </Button>
                              <Button variant="ghost" disabled={busy} onClick={() => setConfirming(null)}>
                                انصراف
                              </Button>
                            </span>
                          </StatusBanner>
                        ) : confirming === "inquiry" ? (
                          repeatQuestion
                        ) : confirming ? (
                          <StatusBanner tone="warning">
                            {confirming === "approved" && opensSecond ? "این تأیید نخست است و وضعیت پرونده را تغییر نمی‌دهد. تأیید نهایی را باید بازبین دیگری ثبت کند." : confirming === "approved" ? "تأیید نهایی قابل بازگشت نیست و صلاحیت مشارکت در بازار را فعال نمی‌کند." : "رد نهایی قابل بازگشت نیست."}
                            <span className={styles.confirm}>
                              <Button
                                variant={confirming === "approved" ? "primary" : "danger"}
                                disabled={busy}
                                onClick={() =>
                                  act("decision", { outcome: confirming, reason }, "تصمیم نهایی ثبت شد.")
                                }
                              >
                                تأیید ثبت
                              </Button>
                              <Button variant="ghost" disabled={busy} onClick={() => setConfirming(null)}>
                                انصراف
                              </Button>
                            </span>
                          </StatusBanner>
                        ) : null}
                      </>
                    )}
                  </SheetBody>
                </Sheet>
              ) : null}
            >
              {signedOut ? null : (
                <Folder>
                  <Tabs
                    items={[
                      { id: "checks", label: "بررسی‌ها", count: detail.checks.length },
                      { id: "history", label: "سابقهٔ تصمیم‌ها", count: detail.history.length },
                    ]}
                    value={tab}
                    onChange={setTab}
                    label="مدارک پرونده"
                    idBase="case"
                  />
                  <TabPanel idBase="case" id="checks" active={tab === "checks"}>
                    <div className={styles.section}>
                      <h2 className="visually-hidden">بررسی‌های انجام‌شده</h2>
                      {detail.checks.length === 0 ? (
                        <p className={styles.total}>بررسی ثبت‌شده‌ای وجود ندارد.</p>
                      ) : (
                        <>
                          <p className={styles.total}>{resultSummary(detail.checks)}</p>
                          <ul className={styles.checks}>
                            {detail.checks.map((check, i) => (
                              <li key={`${check.checkPurpose}-${i}`} className={styles.check}>
                                <div>
                                  <h3 className={styles.checkName}>{label(KYC_CHECK_LABELS, check.checkPurpose)}</h3>
                                  <span className={styles.when}>{formatAdminTs(check.recordedAt)}</span>
                                </div>
                                <Status tone={RESULT_TONES[check.result] ?? "unsure"}>{label(KYC_RESULT_LABELS, check.result)}</Status>
                                <Evidence check={check} />
                              </li>
                            ))}
                          </ul>
                        </>
                      )}
                    </div>
                  </TabPanel>
                  <TabPanel idBase="case" id="history" active={tab === "history"}>
                    <div className={styles.section}>
                      <h2 className="visually-hidden">سابقهٔ تصمیم‌ها</h2>
                      {detail.history.length === 0 ? (
                        <p className={styles.total}>هنوز اقدامی برای این پرونده ثبت نشده است.</p>
                      ) : (
                        <ol className={styles.decisions}>
                          {detail.history.map((h, i) => (
                            <li key={i}>
                              <strong>{(h.outcome && KYC_EVENT_LABELS[h.outcome]) || label(KYC_ACTION_LABELS, h.action)}</strong>
                              <span className={styles.when}>{formatAdminTs(h.decidedAt)}</span>
                              <p className={styles.text}>{h.reason}</p>
                              <span className={styles.when}>
                                {h.outcome && KYC_EVENT_LABELS[h.outcome]
                                  ? null
                                  : `از «${label(KYC_STATUS_LABELS, h.previousStatus)}» به «${label(KYC_STATUS_LABELS, h.newStatus)}»، `}
                                شناسهٔ بازبین{" "}
                                <bdi dir="ltr" className={styles.id}>{h.actorId}</bdi>
                                {h.soleApproval === true ? "، تأیید تک‌نفره" : h.soleApproval === false ? "، تأیید دونفره" : null}
                              </span>
                            </li>
                          ))}
                        </ol>
                      )}
                    </div>
                  </TabPanel>
                </Folder>
              )}
            </Beside>
          </div>
        ) : null}
      </AdminShell>
    </>
  );
}

type Notice = { tone: "success" | "warning" | "info"; text: string };

const PERSON_KINDS = new Set(["iranian_individual_kyc", "ceo_kyc"]);

/**
 * What keeps the case of a person from being approved (D-344); null when nothing does. `open`: this case holds an
 * inquiry that did not match, so it can be asked again. Without one the service decides, and no birth date is known to ask with.
 */
function inquiryState(detail: CaseDetail): { open: boolean; text: string } | null {
  if (!PERSON_KINDS.has(detail.caseKind)) return null;
  const newest = detail.checks.filter((check) => check.checkPurpose === "national_identity").at(-1);
  if (!newest) return { open: false, text: "در این پرونده استعلام کد ملی و تاریخ تولد ثبت نشده است. بدون نتیجهٔ «مطابق»، سرویس هویت تأیید را نمی‌پذیرد. اگر تأیید پذیرفته نشد، پرونده را برای اصلاح برگردانید تا متقاضی ویدئوی تازه بفرستد." };
  if (newest.result === "matched") return null;
  const why = newest.result === "pending" ? "استعلام کد ملی و تاریخ تولد هنوز انجام نشده است."
    : newest.result === "mismatched" ? (newest.inquiry?.lifeStatus === "deceased" ? "طبق پاسخ استعلام، صاحب این کد ملی فوت شده است." : "تاریخ تولد با کد ملی این شخص مطابق نیست.")
    : newest.result === "technical_failure" ? "استعلام کد ملی و تاریخ تولد به‌دلیل خطای فنی کامل نشد." : "پاسخ استعلام کد ملی و تاریخ تولد روشن نبود.";
  return { open: true, text: `${why} تا نتیجه «مطابق» نشود، تأیید ممکن نیست.` };
}

/** The answer of a repeated inquiry, as it is. It decides nothing. */
function inquiryNotice(body: Record<string, unknown>): Notice {
  if (body.result === "matched") return { tone: "success", text: "استعلام انجام شد: کد ملی و تاریخ تولد مطابق است. نام ثبت‌شده در مرجع را با نام متقاضی مقایسه کنید." };
  if (body.result === "mismatched") return { tone: "warning", text: "استعلام انجام شد: نتیجه مطابق نیست. پرونده تغییری نکرد." };
  if (body.result === "technical_failure") return { tone: "warning", text: "استعلام به‌دلیل خطای فنی کامل نشد. پرونده تغییری نکرد." };
  return { tone: "warning", text: "استعلام انجام شد، ولی پاسخ روشن نبود. پرونده تغییری نکرد." };
}

type RepresentativeStep = {
  path: "activate-representative" | "deactivate-representative" | "request-new-video";
  variant: "primary" | "secondary" | "danger";
  text: string;
  reasonHint: string;
  button: string;
  confirm: string;
  confirmButton: string;
  done: string;
  payload?: Record<string, unknown>;
  /** Needs a second, different operator. */
  twoApprovers?: boolean;
  /** Shown with its explanation, but nothing can be sent yet. */
  blocked?: boolean;
};

/** What a `kyc:decide` holder can still do on an approved case of a company (D-290, TD-012). */
function representativeStep(detail: CaseDetail): RepresentativeStep | null {
  if (detail.status !== "approved" || !detail.representative) return null;
  const { authority, identityEvidenceAt, companyRejected } = detail.representative;
  const kept = "این متن در سابقهٔ پرونده می‌ماند. دکمه پس از نوشتن دلیل فعال می‌شود.";
  if (detail.caseKind === "authority" && authority === "active") {
    return {
      path: "deactivate-representative",
      variant: "danger",
      text: "نماینده فعال است. اگر اختیارش را از دست داده، او را غیرفعال کنید.",
      reasonHint: kept,
      button: "غیرفعال کردن نماینده",
      confirm: "نماینده همین حالا غیرفعال می‌شود و با تأییدهای فعلی دوباره فعال نمی‌شود. شرکت تا تأیید نمایندهٔ تازه کسی را ندارد که به نام آن اقدام کند.",
      confirmButton: "تأیید و غیرفعال کردن",
      done: "نماینده غیرفعال شد.",
    };
  }
  if (detail.caseKind === "authority" && authority === "pending") {
    return {
      path: "activate-representative",
      variant: "primary",
      text: identityEvidenceAt
        ? "اختیار امضا تأیید شده است، اما نماینده هنوز فعال نیست. هر سه تأیید شرکت، مدیرعامل و اختیار امضا و مدرک هویت خود مدیرعامل لازم است."
        : "اختیار امضا تأیید شده است، اما مدیرعامل هنوز مدرک هویت خودش را ثبت نکرده است. فعال‌سازی پس از ثبت آن ممکن می‌شود.",
      blocked: !identityEvidenceAt,
      twoApprovers: true,
      payload: { identityEvidenceAt },
      reasonHint: kept,
      button: "بررسی دوبارهٔ فعال‌سازی",
      confirm: `پیش از ادامه، در پروندهٔ «احراز مدیرعامل» امتیازهای احراز هویت تصویری و تاریخ آن‌ها را ببینید؛ امتیازی که پس از تأیید مدیرعامل ثبت شده با این اقدام پذیرفته می‌شود. اگر همهٔ شرط‌ها برقرار باشد، ${detail.approvesAlone ? "نماینده با تأیید شما فعال می‌شود." : "نماینده با تأیید دو بازبین متفاوت فعال می‌شود."}`,
      confirmButton: "تأیید و بررسی",
      done: "نماینده فعال شد.",
    };
  }
  if (detail.caseKind === "ceo_kyc" && authority === "pending" && identityEvidenceAt && !companyRejected) {
    return {
      path: "request-new-video",
      variant: "secondary",
      text: "مدیرعامل تأیید شده است، اما هنوز نمایندهٔ فعال نیست. اگر نتیجهٔ ویدئوی او کافی نیست، ویدئوی تازه بخواهید.",
      reasonHint: "متقاضی این متن را می‌بیند و در سابقهٔ پرونده می‌ماند. دکمه پس از نوشتن دلیل فعال می‌شود.",
      button: "درخواست ویدئوی تازه",
      confirm: "مدرک هویت فعلی کنار گذاشته می‌شود و متقاضی باید ویدئوی تازه بفرستد. تأیید این پرونده تغییر نمی‌کند.",
      confirmButton: "ارسال درخواست",
      done: "درخواست ویدئوی تازه ثبت شد.",
    };
  }
  return null;
}

/** How the state of the case is marked. A state without an entry, such as a technical failure, stays "unsure". */
const STATUS_TONES: Record<string, StatusTone> = {
  approved: "good", rejected: "bad", not_started: "wait", in_progress: "wait", under_review: "wait", correction_required: "wait", closed: "wait",
};

/** How a stored check result is marked. A result without a documented meaning stays "unsure". */
const RESULT_TONES: Record<string, StatusTone> = {
  matched: "good",
  passed: "good",
  approved: "good",
  mismatched: "bad",
  failed: "bad",
  rejected: "bad",
  pending: "wait",
  under_review: "wait",
};

/** Counts the stored results as they are; it derives no verdict (D-119). */
function resultSummary(checks: CaseDetail["checks"]): string {
  const counts = new Map<string, number>();
  for (const check of checks) {
    const name = label(KYC_RESULT_LABELS, check.result);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const parts = [...counts].map(([name, n]) => `${n.toLocaleString("fa-IR")} ${name}`);
  return `${checks.length.toLocaleString("fa-IR")} بررسی: ${parts.join("، ")}.`;
}

const SIGNATURE_LABELS: Record<string, string> = {
  obligatory: "امضای الزامی",
  normal: "امضای عادی",
  obligatory_and_normal: "امضای الزامی و عادی",
};

/** Provider evidence as returned; no threshold or verdict is derived (D-119). */
function Evidence({ check }: { check: CaseDetail["checks"][number] }) {
  const { visual: v, kyb: k, inquiry: q } = check;
  const number = (value: string) => <bdi dir="ltr">{value}</bdi>;
  const facts: Array<[string, ReactNode]> = [];
  if (v) {
    facts.push(["امتیاز تطابق چهره", number(providerScore(v.faceVerification))], ["امتیاز زنده‌بودن", number(providerScore(v.liveness))]);
    if (v.speechSimilarity != null) facts.push(["امتیاز شباهت گفتار", number(providerScore(v.speechSimilarity))]);
    if (v.printLiveness) facts.push(["تشخیص چاپ", providerText(v.printLiveness)]);
    if (v.replayLiveness) facts.push(["تشخیص بازپخش", providerText(v.replayLiveness)]);
  }
  if (k) {
    if (k.companyTitle) facts.push(["نام شرکت", k.companyTitle]);
    if (k.registrationNo) facts.push(["شماره ثبت", number(k.registrationNo)]);
    if (k.registrationStatus) facts.push(["وضعیت ثبتی", k.registrationStatus]);
    if (k.registrationDate) facts.push(["تاریخ ثبت", k.registrationDate]);
    if (k.subjectListed != null) facts.push(["مدیرعامل در فهرست", k.subjectListed ? "بله" : "خیر"]);
    if (k.subjectRoles.length) facts.push(["سمت‌ها", k.subjectRoles.join("، ")]);
    if (k.signatureCategories.length) facts.push(["نوع امضا", k.signatureCategories.map((c) => SIGNATURE_LABELS[c] ?? c).join("، ")]);
    if (k.newspaperDate) facts.push(["تاریخ روزنامه رسمی", k.newspaperDate]);
  }
  // A name or a life status exists only after an answer; the two names stand side by side for the reviewer.
  if (q && (q.registryName || q.lifeStatus)) {
    facts.push(["نام در پاسخ استعلام", q.registryName ?? "اعلام نشده"], ["نام ثبت‌شده در همسو", q.recordedName ?? "ثبت نشده"]);
    if (q.lifeStatus) facts.push(["وضعیت حیات", label(LIFE_STATUS_LABELS, q.lifeStatus)]);
  }
  if (facts.length === 0) return null;
  return (
    <div className={styles.answer}>
      <Terms>
        {facts.map(([name, value]) => <Term key={name} label={name}>{value}</Term>)}
      </Terms>
      {v ? <p className={styles.when}>امتیازها همان پاسخ سرویس احراز هویت‌اند. حد قبولی تعیین نشده است و تصمیم با بازبین است.</p> : null}
      {q ? <p className={styles.when}>سامانه نام‌ها را مقایسه نمی‌کند. مقایسه با بازبین است.</p> : null}
    </div>
  );
}
