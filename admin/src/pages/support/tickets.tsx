import Head from "next/head";
import { FormEvent, useState } from "react";
import { AdminShell } from "../../components/AdminShell";

type Ticket = {
  support_ticket_id: string;
  ticket_type: string;
  status: string;
  user_account_id: string | null;
  summary: string | null;
};

/**
 * Identity discrepancy / support ticket queue.
 * Requires Admin IdP bearer in local operator field for MVP wiring.
 */
export default function SupportTicketsPage() {
  const [token, setToken] = useState("");
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function loadTickets(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/support/tickets", {
        headers: { Authorization: `Bearer ${token.trim()}` },
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(
          typeof body.message === "string"
            ? body.message
            : `Request failed (${res.status})`,
        );
        setTickets([]);
        return;
      }
      setTickets((body.tickets as Ticket[]) || []);
    } catch {
      setError("Support API unreachable");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <Head>
        <title>Identity discrepancies · Admin</title>
      </Head>
      <AdminShell title="Identity discrepancies">
        <p>
          Open tickets for duplicate-identifier conflicts and related identity
          support. A ticket alone does not authorize deactivation or email replace.
        </p>
        <form onSubmit={loadTickets} style={{ display: "grid", gap: "0.75rem", maxWidth: 480 }}>
          <label>
            Admin IdP access token
            <input
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              autoComplete="off"
              style={{ display: "block", width: "100%", marginTop: 4 }}
              required
            />
          </label>
          <button type="submit" disabled={loading}>
            {loading ? "Loading…" : "Load open tickets"}
          </button>
        </form>
        {error ? <p role="alert">{error}</p> : null}
        <ul>
          {tickets.map((t) => (
            <li key={t.support_ticket_id}>
              <strong>{t.ticket_type}</strong> · {t.status}
              {t.summary ? ` — ${t.summary}` : ""}
            </li>
          ))}
        </ul>
      </AdminShell>
    </>
  );
}
