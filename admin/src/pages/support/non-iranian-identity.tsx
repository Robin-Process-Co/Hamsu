import Head from "next/head";
import { FormEvent, useState } from "react";
import { AdminShell } from "../../components/AdminShell";

type CaseRow = {
  verification_case_id: string;
  user_account_id: string | null;
  status: string;
};

export default function NonIranianIdentityPage() {
  const [token, setToken] = useState("");
  const [cases, setCases] = useState<CaseRow[]>([]);
  const [caseId, setCaseId] = useState("");
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  async function loadQueue(event: FormEvent) {
    event.preventDefault();
    setMessage(null);
    const res = await fetch("/api/support/verification/non-iranian-identity", {
      headers: { Authorization: `Bearer ${token.trim()}` },
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMessage(body.message || `Failed (${res.status})`);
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
      setMessage(body.message || `Failed (${res.status})`);
      return;
    }
    setMessage(`Decision recorded: ${outcome}`);
  }

  return (
    <>
      <Head>
        <title>Non-Iranian identity · Admin</title>
      </Head>
      <AdminShell title="Non-Iranian identity review">
        <p>
          Final approval requires explicit <code>kyc:decide</code>. Queue access alone
          is insufficient. No mandatory video or phone call for all applicants.
        </p>
        <form onSubmit={loadQueue} style={{ display: "grid", gap: "0.75rem", maxWidth: 520 }}>
          <label>
            Admin IdP access token
            <input
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              required
              style={{ display: "block", width: "100%", marginTop: 4 }}
            />
          </label>
          <button type="submit">Load queue</button>
        </form>
        <ul>
          {cases.map((c) => (
            <li key={c.verification_case_id}>
              <button type="button" onClick={() => setCaseId(c.verification_case_id)}>
                {c.verification_case_id}
              </button>{" "}
              · {c.status}
            </li>
          ))}
        </ul>
        <div style={{ display: "grid", gap: "0.75rem", maxWidth: 520, marginTop: "1rem" }}>
          <label>
            Case id
            <input
              value={caseId}
              onChange={(e) => setCaseId(e.target.value)}
              style={{ display: "block", width: "100%", marginTop: 4 }}
            />
          </label>
          <label>
            Decision reason
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              style={{ display: "block", width: "100%", marginTop: 4 }}
            />
          </label>
          <div style={{ display: "flex", gap: "0.75rem" }}>
            <button type="button" onClick={() => void decide("approved")}>
              Approve
            </button>
            <button type="button" onClick={() => void decide("rejected")}>
              Reject
            </button>
          </div>
        </div>
        {message ? <p role="status">{message}</p> : null}
      </AdminShell>
    </>
  );
}
