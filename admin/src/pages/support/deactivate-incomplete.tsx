import Head from "next/head";
import { FormEvent, useState } from "react";
import { AdminShell } from "../../components/AdminShell";

export default function DeactivateIncompletePage() {
  const [token, setToken] = useState("");
  const [userAccountId, setUserAccountId] = useState("");
  const [supportTicketId, setSupportTicketId] = useState("");
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setMessage(null);
    const res = await fetch("/api/support/registration/deactivate-incomplete", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token.trim()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ userAccountId, supportTicketId, reason }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMessage(body.message || `Failed (${res.status})`);
      return;
    }
    setMessage("Eligible incomplete registration deactivated; sessions and open codes invalidated.");
  }

  return (
    <>
      <Head>
        <title>Incomplete registration · Admin</title>
      </Head>
      <AdminShell title="Deactivate incomplete registration">
        <p>
          Section 10 path only: identity incomplete, no obligation/contract/financial
          history, authorized review. History is retained. D-124 permission key remains
          OPEN — interim gate is <code>super_admin</code> only.
        </p>
        <form onSubmit={onSubmit} style={{ display: "grid", gap: "0.75rem", maxWidth: 520 }}>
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
          <label>
            User account id
            <input
              value={userAccountId}
              onChange={(e) => setUserAccountId(e.target.value)}
              required
              style={{ display: "block", width: "100%", marginTop: 4 }}
            />
          </label>
          <label>
            Support ticket id (type incomplete_registration_deactivation)
            <input
              value={supportTicketId}
              onChange={(e) => setSupportTicketId(e.target.value)}
              required
              style={{ display: "block", width: "100%", marginTop: 4 }}
            />
          </label>
          <label>
            Reason
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
              rows={3}
              style={{ display: "block", width: "100%", marginTop: 4 }}
            />
          </label>
          <button type="submit">Deactivate eligible registration</button>
        </form>
        {message ? <p role="status">{message}</p> : null}
      </AdminShell>
    </>
  );
}
