import Head from "next/head";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { useRouter } from "next/router";
import { AdminShell } from "../../../../components/AdminShell";
import { Button } from "../../../../components/ui/Button";
import { TextArea } from "../../../../components/ui/Field";
import { Panel, panelStyles } from "../../../../components/ui/Panel";
import { StatusBanner } from "../../../../components/ui/StatusBanner";
import { useAdminSession } from "../../../../lib/use-admin-session";

type CaseDetail = {
  case: {
    verificationCaseId: string;
    caseKind: string;
    status: string;
    userAccountId: string | null;
    decisionReason: string | null;
    decidedByActorId: string | null;
  };
  checks: Array<{ checkPurpose: string; result: string; recordedAt: string }>;
  decisionHistory: Array<{
    action: string;
    outcome: string | null;
    reason: string;
    decidedAt: string;
    permissionKeyUsed: string;
  }>;
  evidence: { documentCount: number; documents?: Array<{ documentCode: string; contentType: string | null }> };
  evidenceAccessGranted: boolean;
  eligibility: {
    participationAllowed: boolean;
    blockedReasons: string[];
  } | null;
};

export default function KycCaseDetailPage() {
  const router = useRouter();
  const caseId = typeof router.query.id === "string" ? router.query.id : "";
  const session = useAdminSession();
  const canDecide = session.permissions.includes("kyc:decide");
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [tone, setTone] = useState<"error" | "success" | "info">("info");

  const load = useCallback(async () => {
    if (!caseId) return;
    const res = await fetch(`/api/support/verification/cases/${caseId}`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setTone("error");
      setMessage(body.message || `بارگذاری پرونده ناموفق (${res.status})`);
      return;
    }
    setDetail(body as CaseDetail);
  }, [caseId]);

  useEffect(() => {
    if (!session.loading && caseId) void load();
  }, [session.loading, caseId, load]);

  async function requestMissing(event: FormEvent) {
    event.preventDefault();
    setMessage(null);
    const res = await fetch(`/api/support/verification/cases/${caseId}/request-missing-info`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setTone("error");
      setMessage(body.message || `درخواست اطلاعات ناموفق (${res.status})`);
      return;
    }
    setTone("success");
    setMessage("درخواست اطلاعات تکمیلی ثبت شد.");
    await load();
  }

  async function decide(outcome: "approved" | "rejected") {
    setMessage(null);
    if (!canDecide) {
      setTone("error");
      setMessage("مجوز kyc:decide برای تصمیم نهایی موجود نیست.");
      return;
    }
    const res = await fetch("/api/support/verification/decide", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ verificationCaseId: caseId, outcome, reason }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setTone("error");
      setMessage(body.message || `تصمیم ناموفق (${res.status})`);
      return;
    }
    setTone("success");
    setMessage(outcome === "approved" ? "تأیید ثبت شد." : "رد ثبت شد.");
    await load();
  }

  return (
    <>
      <Head>
        <title>پرونده احراز · همسو ادمین</title>
      </Head>
      <AdminShell
        title="جزئیات پرونده احراز"
        support="مدارک محدود فقط با kyc:decide نمایش داده می‌شوند. بایومتریک و محتوای سند در لاگ نیست."
        username={session.username}
      >
        {message ? <StatusBanner tone={tone}>{message}</StatusBanner> : null}

        <Panel title="وضعیت پرونده">
          {!detail ? (
            <p className={panelStyles.muted}>در حال بارگذاری…</p>
          ) : (
            <ul className={panelStyles.list}>
              <li className={panelStyles.listItem}>
                شناسه:{" "}
                <span className="ltr-isolate" dir="ltr">
                  {detail.case.verificationCaseId}
                </span>
              </li>
              <li className={panelStyles.listItem}>نوع: {detail.case.caseKind}</li>
              <li className={panelStyles.listItem}>وضعیت: {detail.case.status}</li>
              <li className={panelStyles.listItem}>
                صلاحیت مشارکت:{" "}
                {detail.eligibility
                  ? detail.eligibility.participationAllowed
                    ? "مجاز"
                    : `مسدود (${detail.eligibility.blockedReasons.join(", ")})`
                  : "—"}
              </li>
            </ul>
          )}
        </Panel>

        <Panel title="شواهد محدود">
          {!detail ? null : detail.evidenceAccessGranted ? (
            <>
              <p className={panelStyles.muted}>
                تعداد سند: {detail.evidence.documentCount} (فقط فراداده؛ بدون بایت سند)
              </p>
              <ul className={panelStyles.list}>
                {(detail.evidence.documents || []).map((d, i) => (
                  <li key={i} className={panelStyles.listItem}>
                    {d.documentCode}
                    {d.contentType ? ` · ${d.contentType}` : ""}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className={panelStyles.muted}>
              دسترسی به شواهد محدود نیازمند kyc:decide است. تعداد سند ثبت‌شده:{" "}
              {detail.evidence.documentCount}
            </p>
          )}
        </Panel>

        <Panel title="تاریخچه تصمیم">
          {!detail || detail.decisionHistory.length === 0 ? (
            <p className={panelStyles.muted}>سابقه‌ای نیست.</p>
          ) : (
            <ul className={panelStyles.list}>
              {detail.decisionHistory.map((h, i) => (
                <li key={i} className={panelStyles.listItem}>
                  {h.action}
                  {h.outcome ? ` → ${h.outcome}` : ""} · {h.reason} · {h.permissionKeyUsed}
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="اقدامات">
          <form onSubmit={requestMissing} style={{ display: "grid", gap: "var(--space-4)", maxWidth: 560 }}>
            <TextArea
              label="دلیل (الزامی برای همه اقدامات)"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              required
            />
            <div className={panelStyles.actions}>
              <Button type="submit" variant="secondary">
                درخواست اطلاعات ناقص
              </Button>
              <Button
                type="button"
                variant="primary"
                disabled={!canDecide}
                onClick={() => void decide("approved")}
              >
                تأیید نهایی
              </Button>
              <Button
                type="button"
                variant="danger"
                disabled={!canDecide}
                onClick={() => void decide("rejected")}
              >
                رد نهایی
              </Button>
            </div>
            {!canDecide ? (
              <p className={panelStyles.muted}>دکمه‌های تأیید/رد بدون kyc:decide غیرفعال‌اند.</p>
            ) : null}
          </form>
        </Panel>
      </AdminShell>
    </>
  );
}
