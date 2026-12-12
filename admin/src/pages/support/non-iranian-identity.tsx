import Head from "next/head";
import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/router";
import { AdminShell } from "../../components/AdminShell";
import { Button } from "../../components/ui/Button";
import { TextArea, TextInput } from "../../components/ui/Field";
import { Panel, panelStyles } from "../../components/ui/Panel";
import { StatusBanner } from "../../components/ui/StatusBanner";

type CaseRow = {
  verification_case_id: string;
  user_account_id: string | null;
  status: string;
};

export default function NonIranianIdentityPage() {
  const router = useRouter();
  const [username, setUsername] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [cases, setCases] = useState<CaseRow[]>([]);
  const [caseId, setCaseId] = useState("");
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [tone, setTone] = useState<"error" | "success" | "info">("info");

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/auth/me");
      if (!res.ok) {
        void router.replace("/login");
        return;
      }
      const me = await res.json();
      if (me.state !== "active") {
        void router.replace(me.state === "setup_password" ? "/setup/password" : "/setup/totp");
        return;
      }
      setUsername(me.username);
    })();
  }, [router]);

  async function loadQueue(event: FormEvent) {
    event.preventDefault();
    setMessage(null);
    const res = await fetch("/api/support/verification/non-iranian-identity", {
      headers: { Authorization: `Bearer ${token.trim()}` },
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setTone("error");
      setMessage(body.message || `ناموفق (${res.status})`);
      return;
    }
    setCases((body.cases as CaseRow[]) || []);
  }

  async function decide(outcome: "approved" | "rejected") {
    setMessage(null);
    const res = await fetch("/api/support/verification/non-iranian-identity/decide", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token.trim()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        verificationCaseId: caseId,
        outcome,
        reason,
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setTone("error");
      setMessage(body.message || `ناموفق (${res.status})`);
      return;
    }
    setTone("success");
    setMessage(outcome === "approved" ? "تصمیم: تأیید ثبت شد." : "تصمیم: رد ثبت شد.");
  }

  return (
    <>
      <Head>
        <title>هویت غیرایرانی · همسو ادمین</title>
      </Head>
      <AdminShell
        title="بررسی هویت غیرایرانی"
        support="تأیید نهایی نیازمند مجوز صریح kyc:decide است. دسترسی به صف به‌تنهایی کافی نیست."
        username={username}
      >
        <Panel title="بارگذاری صف">
          <form onSubmit={loadQueue} style={{ display: "grid", gap: "var(--space-4)", maxWidth: 520 }}>
            <TextInput
              label="توکن دسترسی IdP ادمین"
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              required
              ltr
              autoComplete="off"
            />
            <Button type="submit" variant="primary">
              بارگذاری صف
            </Button>
          </form>
        </Panel>

        <Panel title="موارد صف">
          {cases.length === 0 ? (
            <p className={panelStyles.muted}>موردی نیست.</p>
          ) : (
            <ul className={panelStyles.list}>
              {cases.map((c) => (
                <li key={c.verification_case_id} className={panelStyles.listItem}>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setCaseId(c.verification_case_id)}
                  >
                    <span className="ltr-isolate" dir="ltr">
                      {c.verification_case_id}
                    </span>
                  </Button>{" "}
                  · {c.status}
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="ثبت تصمیم">
          <div style={{ display: "grid", gap: "var(--space-4)", maxWidth: 520 }}>
            <TextInput
              label="شناسه پرونده"
              value={caseId}
              onChange={(e) => setCaseId(e.target.value)}
              ltr
            />
            <TextArea
              label="دلیل تصمیم"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
            />
            <div className={panelStyles.actions}>
              <Button type="button" variant="primary" onClick={() => void decide("approved")}>
                تأیید
              </Button>
              <Button type="button" variant="danger" onClick={() => void decide("rejected")}>
                رد
              </Button>
            </div>
          </div>
          {message ? <StatusBanner tone={tone}>{message}</StatusBanner> : null}
        </Panel>
      </AdminShell>
    </>
  );
}
