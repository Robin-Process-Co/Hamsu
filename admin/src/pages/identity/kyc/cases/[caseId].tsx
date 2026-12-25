import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AdminShell } from "../../../../components/AdminShell";
import { Button } from "../../../../components/ui/Button";
import { TextArea } from "../../../../components/ui/Field";
import { Panel, panelStyles } from "../../../../components/ui/Panel";
import { StatusBanner } from "../../../../components/ui/StatusBanner";
import {
  KYC_ACTION_LABELS,
  KYC_CHECK_LABELS,
  KYC_KIND_LABELS,
  KYC_RESULT_LABELS,
  KYC_STATUS_LABELS,
  formatAdminTs,
  label,
  providerScore,
  providerText,
} from "../../../../lib/kyc-labels";
import { currentHold, readUnauthenticated, refreshHeldPage, sendAdminCommand, useCommandHold, useHoldRefresh, useKeepsTypedText } from "../../../../lib/admin-command";
import { refusalMessage } from "../../../../lib/command-outcome";
import styles from "../../../../components/ui/Collection.module.css";

type CaseDetail = {
  verificationCaseId: string;
  caseKind: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  decisionReason: string | null;
  applicant: {
    userAccountId: string | null;
    accountCategory: string | null;
    name: string | null;
    emailMasked: string;
  };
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
  }>;
  history: Array<{
    action: string;
    outcome: string | null;
    reason: string;
    actorId: string;
    previousStatus: string | null;
    newStatus: string | null;
    decidedAt: string;
  }>;
};

type Capabilities = { queueAccess: boolean; preliminaryReview: boolean; finalDecision: boolean };

const ERROR_TEXT: Record<string, string> = {
  CASE_ALREADY_DECIDED: "این پرونده قبلاً تصمیم‌گیری شده است.",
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
  const [notice, setNotice] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<"approved" | "rejected" | "correction" | null>(null);

  // Applicant evidence is not shown without a session; the typed reason stays.
  const hold = useCommandHold();
  const signedOut = hold.phase === "signed_out";

  /** Only the latest read counts: an older one may show the case from before a decision. */
  const latest = useRef(0);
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
  async function act(path: string, payload: Record<string, unknown>, success: string) {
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
    setNotice(success);
    setReason("");
    await load();
  }

  const actionable = detail?.status === "under_review";
  const reasonOk = reason.trim().length > 0 && reason.trim().length <= 2000;

  return (
    <>
      <Head>
        <title>پرونده احراز · همسو ادمین</title>
      </Head>
      <AdminShell
        title="پرونده احراز"
        support="بررسی شواهد و ثبت اقدام. تأیید هویت، صلاحیت مشارکت را فعال نمی‌کند."
        pageAction={
          caps?.queueAccess ? <Link href="/identity/kyc/queues">بازگشت به صف</Link> : undefined
        }
      >
        {denied ? <StatusBanner tone="error">مجوز مشاهده این پرونده موجود نیست.</StatusBanner> : null}
        {notFound ? <StatusBanner tone="error">پرونده پیدا نشد.</StatusBanner> : null}
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        {notice ? <StatusBanner tone="success">{notice}</StatusBanner> : null}
        {loadError ? (
          <>
            <StatusBanner tone="error">{loadError}</StatusBanner>
            <div>
              <Button variant="secondary" onClick={() => void (hold.phase === "none" ? load() : refreshHeldPage())}>خواندن دوبارهٔ پرونده</Button>
            </div>
          </>
        ) : null}
        {detail ? (
          <>
            {signedOut ? null : (
            <>
            <Panel title="خلاصه پرونده">
              <dl className={styles.sectionList}>
                <dt>شناسه</dt>
                <dd className="ltr-isolate" dir="ltr">{detail.verificationCaseId}</dd>
                <dt>نوع</dt>
                <dd>{label(KYC_KIND_LABELS, detail.caseKind)}</dd>
                <dt>وضعیت</dt>
                <dd>{label(KYC_STATUS_LABELS, detail.status)}</dd>
                <dt>متقاضی</dt>
                <dd>
                  {detail.applicant.name || "ثبت نشده"} ·{" "}
                  <span className="ltr-isolate" dir="ltr">{detail.applicant.emailMasked}</span>
                </dd>
                <dt>آخرین تغییر</dt>
                <dd>{formatAdminTs(detail.updatedAt)}</dd>
                {detail.decisionReason ? (
                  <>
                    <dt>آخرین دلیل ثبت‌شده</dt>
                    <dd>{detail.decisionReason}</dd>
                  </>
                ) : null}
              </dl>
            </Panel>

            <Panel title="بررسی‌ها">
              {detail.checks.length === 0 ? (
                <p className={panelStyles.body}>بررسی ثبت‌شده‌ای وجود ندارد.</p>
              ) : (
                <div className={styles.tableWrap} role="region" aria-label="جدول بررسی‌های پرونده" tabIndex={0}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>بررسی</th>
                        <th>نتیجه</th>
                        <th>زمان</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.checks.map((check, i) => (
                        <tr key={`${check.checkPurpose}-${i}`}>
                          <td>{label(KYC_CHECK_LABELS, check.checkPurpose)}</td>
                          <td>
                            {label(KYC_RESULT_LABELS, check.result)}
                            <Evidence check={check} />
                          </td>
                          <td>{formatAdminTs(check.recordedAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className={styles.unavailable}>
                نتایج ارائه‌دهنده فقط شواهد بررسی‌اند. آستانه عددی تعیین نشده است و تصمیم با بازبین است.
              </p>
            </Panel>
            </>
            )}

            {caps?.finalDecision || caps?.preliminaryReview ? (
              <Panel title="اقدام بازبین">
                {!actionable ? (
                  <p className={panelStyles.body}>
                    این پرونده در وضعیت «{label(KYC_STATUS_LABELS, detail.status)}» است و اقدامی برای آن باز نیست.
                  </p>
                ) : (
                  <>
                    <TextArea
                      label="دلیل"
                      hint="برای متقاضی و سابقه ممیزی ثبت می‌شود."
                      value={reason}
                      maxLength={2000}
                      rows={4}
                      onChange={(e) => setReason(e.target.value)}
                    />
                    <div className={styles.pager}>
                      {caps.preliminaryReview ? (
                        <Button variant="secondary" disabled={busy || !reasonOk} onClick={() => setConfirming("correction")}>
                          درخواست اصلاح از متقاضی
                        </Button>
                      ) : null}
                      {caps.finalDecision ? (
                        <>
                          <Button
                            variant="primary"
                            disabled={busy || !reasonOk}
                            onClick={() => setConfirming("approved")}
                          >
                            تأیید نهایی
                          </Button>
                          <Button
                            variant="danger"
                            disabled={busy || !reasonOk}
                            onClick={() => setConfirming("rejected")}
                          >
                            رد نهایی
                          </Button>
                        </>
                      ) : null}
                    </div>
                    {confirming === "correction" ? (
                      <StatusBanner tone="info">
                        پرونده برای اصلاح به متقاضی برمی‌گردد و دلیل به او نمایش داده می‌شود. این تصمیم نهایی نیست.{" "}
                        <Button
                          variant="secondary"
                          disabled={busy}
                          onClick={() =>
                            act("request-missing-information", { reason }, "درخواست اصلاح ثبت شد.")
                          }
                        >
                          ارسال درخواست
                        </Button>{" "}
                        <Button variant="ghost" disabled={busy} onClick={() => setConfirming(null)}>
                          انصراف
                        </Button>
                      </StatusBanner>
                    ) : confirming ? (
                      <StatusBanner tone="warning">
                        {confirming === "approved" ? "تأیید نهایی" : "رد نهایی"} قابل بازگشت نیست.{" "}
                        <Button
                          variant={confirming === "approved" ? "primary" : "danger"}
                          disabled={busy}
                          onClick={() =>
                            act("decision", { outcome: confirming, reason }, "تصمیم نهایی ثبت شد.")
                          }
                        >
                          تأیید ثبت
                        </Button>{" "}
                        <Button variant="ghost" disabled={busy} onClick={() => setConfirming(null)}>
                          انصراف
                        </Button>
                      </StatusBanner>
                    ) : null}
                  </>
                )}
              </Panel>
            ) : null}

            {signedOut ? null : (
            <Panel title="سابقه تصمیم‌ها">
              {detail.history.length === 0 ? (
                <p className={panelStyles.body}>اقدامی ثبت نشده است.</p>
              ) : (
                <ol className={styles.sectionList}>
                  {detail.history.map((h, i) => (
                    <li key={i}>
                      {label(KYC_ACTION_LABELS, h.action)} · {formatAdminTs(h.decidedAt)} ·{" "}
                      {label(KYC_STATUS_LABELS, h.previousStatus)} ← {label(KYC_STATUS_LABELS, h.newStatus)}
                      <br />
                      {h.reason}
                      <br />
                      <span className="ltr-isolate" dir="ltr">{h.actorId}</span>
                    </li>
                  ))}
                </ol>
              )}
            </Panel>
            )}
          </>
        ) : null}
      </AdminShell>
    </>
  );
}

const SIGNATURE_LABELS: Record<string, string> = {
  obligatory: "امضای الزامی",
  normal: "امضای عادی",
  obligatory_and_normal: "امضای الزامی و عادی",
};

/** Provider evidence as returned; no threshold or verdict is derived (D-119). */
function Evidence({ check }: { check: CaseDetail["checks"][number] }) {
  const v = check.visual;
  const k = check.kyb;
  if (!v && !k) return null;
  return (
    <dl className={styles.sectionList}>
      {v ? (
        <>
          <dt>امتیاز تطابق چهره</dt>
          <dd><bdi dir="ltr">{providerScore(v.faceVerification)}</bdi></dd>
          <dt>امتیاز زنده‌بودن</dt>
          <dd><bdi dir="ltr">{providerScore(v.liveness)}</bdi></dd>
          {v.speechSimilarity != null ? (
            <>
              <dt>امتیاز شباهت گفتار</dt>
              <dd><bdi dir="ltr">{providerScore(v.speechSimilarity)}</bdi></dd>
            </>
          ) : null}
          {v.printLiveness ? (
            <>
              <dt>تشخیص چاپ</dt>
              <dd>{providerText(v.printLiveness)}</dd>
            </>
          ) : null}
          {v.replayLiveness ? (
            <>
              <dt>تشخیص بازپخش</dt>
              <dd>{providerText(v.replayLiveness)}</dd>
            </>
          ) : null}
        </>
      ) : null}
      {k ? (
        <>
          {k.companyTitle ? (
            <>
              <dt>نام شرکت</dt>
              <dd>{k.companyTitle}</dd>
            </>
          ) : null}
          {k.registrationNo ? (
            <>
              <dt>شماره ثبت</dt>
              <dd className="ltr-isolate" dir="ltr">{k.registrationNo}</dd>
            </>
          ) : null}
          {k.registrationStatus ? (
            <>
              <dt>وضعیت ثبتی</dt>
              <dd>{k.registrationStatus}</dd>
            </>
          ) : null}
          {k.registrationDate ? (
            <>
              <dt>تاریخ ثبت</dt>
              <dd>{k.registrationDate}</dd>
            </>
          ) : null}
          {k.subjectListed != null ? (
            <>
              <dt>مدیرعامل در فهرست</dt>
              <dd>{k.subjectListed ? "بله" : "خیر"}</dd>
            </>
          ) : null}
          {k.subjectRoles.length ? (
            <>
              <dt>سمت‌ها</dt>
              <dd>{k.subjectRoles.join("، ")}</dd>
            </>
          ) : null}
          {k.signatureCategories.length ? (
            <>
              <dt>نوع امضا</dt>
              <dd>{k.signatureCategories.map((c) => SIGNATURE_LABELS[c] ?? c).join("، ")}</dd>
            </>
          ) : null}
          {k.newspaperDate ? (
            <>
              <dt>تاریخ روزنامه رسمی</dt>
              <dd>{k.newspaperDate}</dd>
            </>
          ) : null}
        </>
      ) : null}
    </dl>
  );
}
