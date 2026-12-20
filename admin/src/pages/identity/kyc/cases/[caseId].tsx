import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import { useCallback, useEffect, useState } from "react";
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
} from "../../../../lib/kyc-labels";
import styles from "../../parties/parties.module.css";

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
    evidence: Record<string, string | null> | null;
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

const EVIDENCE_LABELS: Record<string, string> = {
  faceVerification: "تطبیق چهره",
  liveness: "زنده‌بودن",
  speechSimilarity: "شباهت گفتار",
  printLiveness: "تشخیص چاپ",
  replayLiveness: "تشخیص بازپخش",
};

const ERROR_TEXT: Record<string, string> = {
  CASE_ALREADY_DECIDED: "این پرونده قبلاً تصمیم‌گیری شده است.",
  CASE_NOT_SUBMITTED: "فقط پرونده‌ای که در وضعیت «در بررسی» است قابل اقدام است.",
  KYC_COMMAND_UNAVAILABLE: "ثبت تصمیم نهایی فعلاً در دسترس نیست. تغییری اعمال نشد.",
  FORBIDDEN: "مجوز این اقدام موجود نیست.",
  VALIDATION: "دلیل را وارد کنید (حداکثر ۲۰۰۰ نویسه).",
};

export default function KycCasePage() {
  const router = useRouter();
  const caseId = typeof router.query.caseId === "string" ? router.query.caseId : "";
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<"approved" | "rejected" | null>(null);

  const load = useCallback(async () => {
    if (!caseId) return;
    try {
      const res = await fetch(`/api/identity/kyc/cases/${encodeURIComponent(caseId)}`);
      const body = await res.json().catch(() => ({}));
      if (res.status === 401) {
        window.location.assign("/login");
        return;
      }
      if (res.status === 403) {
        setDenied(true);
        return;
      }
      if (res.status === 404 || res.status === 400) {
        setNotFound(true);
        return;
      }
      if (!res.ok) {
        setError(typeof body.message === "string" ? body.message : "بارگذاری پرونده ممکن نشد.");
        return;
      }
      setDetail(body.case);
      setCaps(body.capabilities);
    } catch {
      setError("سرویس پرونده در دسترس نیست.");
    }
  }, [caseId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(path: string, payload: Record<string, unknown>, success: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/identity/kyc/cases/${encodeURIComponent(caseId)}/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const code = typeof body.code === "string" ? body.code : "";
        setError(ERROR_TEXT[code] || `اقدام انجام نشد (${res.status}).`);
        return;
      }
      setNotice(success);
      setReason("");
      setConfirming(null);
      await load();
    } catch {
      setError("سرویس در دسترس نیست. تغییری اعمال نشد.");
    } finally {
      setBusy(false);
    }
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
          <Link href="/identity/kyc/queues">
            بازگشت به صف
          </Link>
        }
      >
        {denied ? <StatusBanner tone="error">مجوز مشاهده این پرونده موجود نیست.</StatusBanner> : null}
        {notFound ? <StatusBanner tone="error">پرونده پیدا نشد.</StatusBanner> : null}
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        {notice ? <StatusBanner tone="success">{notice}</StatusBanner> : null}
        {detail ? (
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
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>بررسی</th>
                        <th>نتیجه</th>
                        <th>زمان</th>
                        <th>شواهد ارائه‌دهنده</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.checks.map((check, i) => (
                        <tr key={`${check.checkPurpose}-${i}`}>
                          <td>{label(KYC_CHECK_LABELS, check.checkPurpose)}</td>
                          <td>{label(KYC_RESULT_LABELS, check.result)}</td>
                          <td>{formatAdminTs(check.recordedAt)}</td>
                          <td>
                            {check.evidence ? (
                              <ul className={styles.sectionList}>
                                {Object.entries(check.evidence).map(([k, v]) => (
                                  <li key={k}>
                                    {EVIDENCE_LABELS[k] ?? k}:{" "}
                                    <span className="ltr-isolate" dir="ltr">{v ?? "—"}</span>
                                  </li>
                                ))}
                              </ul>
                            ) : (
                              <span className={styles.unavailable}>—</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className={styles.unavailable}>
                آستانه عددی برای امتیازها تعیین نشده است. تصمیم با بازبین است.
              </p>
            </Panel>

            {caps && (caps.preliminaryReview || caps.finalDecision) ? (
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
                        <Button
                          variant="secondary"
                          disabled={busy || !reasonOk}
                          onClick={() =>
                            act("request-missing-information", { reason }, "پرونده برای اصلاح به متقاضی بازگشت.")
                          }
                        >
                          درخواست تکمیل اطلاعات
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
                    {confirming ? (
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
          </>
        ) : null}
      </AdminShell>
    </>
  );
}
