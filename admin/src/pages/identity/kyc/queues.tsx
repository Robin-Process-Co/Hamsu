import Head from "next/head";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { Button } from "../../../components/ui/Button";
import { Panel, panelStyles } from "../../../components/ui/Panel";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { useAdminSession } from "../../../lib/use-admin-session";

type CaseRow = {
  verification_case_id: string;
  user_account_id: string | null;
  case_kind: string;
  status: string;
  updated_at: string;
};

const QUEUE_LABELS: Record<string, string> = {
  iranian_individual_kyc: "احراز فرد ایرانی",
  company_kyb: "احراز شرکت",
  ceo_kyc: "احراز مدیرعامل",
  authority: "بررسی اختیار امضا",
  non_iranian_identity: "هویت غیرایرانی",
  non_iranian_mobile: "موبایل غیرایرانی",
  representative_change: "تغییر نماینده",
};

export default function KycQueuesPage() {
  const session = useAdminSession();
  const [queues, setQueues] = useState<Record<string, CaseRow[]>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [tone, setTone] = useState<"error" | "success" | "info">("info");
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setMessage(null);
    const res = await fetch("/api/support/verification/queues");
    const body = await res.json().catch(() => ({}));
    setLoading(false);
    if (!res.ok) {
      setTone("error");
      setMessage(body.message || `بارگذاری صف ناموفق (${res.status})`);
      return;
    }
    setQueues((body.queues as Record<string, CaseRow[]>) || {});
  }, []);

  useEffect(() => {
    if (!session.loading) void load();
  }, [session.loading, load]);

  return (
    <>
      <Head>
        <title>صف‌های احراز · همسو ادمین</title>
      </Head>
      <AdminShell
        title="صف بررسی احراز هویت"
        support="مشاهده صف به‌معنای مجوز تصمیم نهایی نیست. تأیید/رد نیازمند kyc:decide است."
        username={session.username}
      >
        <Panel title="صف‌های فعال">
          <div className={panelStyles.actions}>
            <Button type="button" variant="primary" onClick={() => void load()} disabled={loading}>
              تازه‌سازی
            </Button>
          </div>
          {message ? <StatusBanner tone={tone}>{message}</StatusBanner> : null}
          {Object.keys(QUEUE_LABELS).map((kind) => {
            const cases = queues[kind] || [];
            return (
              <div key={kind} style={{ marginTop: "var(--space-4)" }}>
                <h3 style={{ margin: "0 0 var(--space-2)" }}>
                  {QUEUE_LABELS[kind]}{" "}
                  <span className={panelStyles.muted}>({cases.length})</span>
                </h3>
                {cases.length === 0 ? (
                  <p className={panelStyles.muted}>موردی در این صف نیست.</p>
                ) : (
                  <ul className={panelStyles.list}>
                    {cases.map((c) => (
                      <li key={c.verification_case_id} className={panelStyles.listItem}>
                        <Link href={`/identity/kyc/cases/${c.verification_case_id}`}>
                          <span className="ltr-isolate" dir="ltr">
                            {c.verification_case_id}
                          </span>
                        </Link>{" "}
                        · {c.status}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </Panel>
      </AdminShell>
    </>
  );
}
