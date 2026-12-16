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
  status: string;
};

/** Foreign mobile review — independent of foreign identity approval. */
export default function ForeignMobilePage() {
  const session = useAdminSession();
  const [cases, setCases] = useState<CaseRow[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [tone, setTone] = useState<"error" | "success" | "info">("info");

  const load = useCallback(async () => {
    const res = await fetch("/api/support/verification/non-iranian-mobile");
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setTone("error");
      setMessage(body.message || `بارگذاری ناموفق (${res.status})`);
      return;
    }
    setCases((body.cases as CaseRow[]) || []);
    setMessage(null);
  }, []);

  useEffect(() => {
    if (!session.loading) void load();
  }, [session.loading, load]);

  return (
    <>
      <Head>
        <title>موبایل غیرایرانی · همسو ادمین</title>
      </Head>
      <AdminShell
        title="بررسی موبایل غیرایرانی"
        support="این صف از تصمیم هویت غیرایرانی جدا است. پروتکل ارائه‌دهنده اختراع نمی‌شود."
        username={session.username}
      >
        <Panel title="صف موبایل غیرایرانی">
          <div className={panelStyles.actions}>
            <Button type="button" variant="primary" onClick={() => void load()}>
              تازه‌سازی
            </Button>
          </div>
          {message ? <StatusBanner tone={tone}>{message}</StatusBanner> : null}
          {cases.length === 0 ? (
            <p className={panelStyles.muted}>موردی نیست.</p>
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
        </Panel>
      </AdminShell>
    </>
  );
}
