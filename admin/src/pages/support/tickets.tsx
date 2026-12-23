import Head from "next/head";
import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/router";
import { AdminShell } from "../../components/AdminShell";
import { Button } from "../../components/ui/Button";
import { TextInput } from "../../components/ui/Field";
import { Panel, panelStyles } from "../../components/ui/Panel";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { SUPPORT_TICKET_STATUS_LABELS, SUPPORT_TICKET_TYPE_LABELS, adminLabel } from "../../lib/admin-labels";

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
  const router = useRouter();
  const [token, setToken] = useState("");
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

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
    })();
  }, [router]);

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
            : `درخواست ناموفق بود (${res.status})`,
        );
        setTickets([]);
        return;
      }
      setTickets((body.tickets as Ticket[]) || []);
    } catch {
      setError("رابط پشتیبانی در دسترس نیست.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <Head>
        <title>اختلافات هویت · همسو ادمین</title>
      </Head>
      <AdminShell
        title="اختلافات هویت"
        support="تیکت‌های باز مربوط به تعارض شناسه‌ها. تیکت به‌تنهایی مجوز غیرفعال‌سازی یا جایگزینی ایمیل نمی‌دهد."
      >
        <Panel title="بارگذاری صف">
          <form onSubmit={loadTickets} style={{ display: "grid", gap: "var(--space-4)", maxWidth: 480 }}>
            <TextInput
              label="توکن دسترسی IdP ادمین"
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              autoComplete="off"
              required
              ltr
            />
            <Button type="submit" variant="primary" disabled={loading}>
              {loading ? "در حال بارگذاری…" : "بارگذاری تیکت‌های باز"}
            </Button>
          </form>
          {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        </Panel>
        <Panel title="تیکت‌های باز">
          {tickets.length === 0 ? (
            <p className={panelStyles.muted}>موردی برای نمایش نیست.</p>
          ) : (
            <div className={panelStyles.tableScroll} aria-label="جدول تیکت‌ها">
              <table className={panelStyles.table}>
                <thead>
                  <tr>
                    <th scope="col">نوع</th>
                    <th scope="col">وضعیت</th>
                    <th scope="col">شناسه</th>
                    <th scope="col">خلاصه</th>
                  </tr>
                </thead>
                <tbody>
                  {tickets.map((t) => (
                    <tr key={t.support_ticket_id}>
                      <td>{adminLabel(SUPPORT_TICKET_TYPE_LABELS, t.ticket_type)}</td>
                      <td>{adminLabel(SUPPORT_TICKET_STATUS_LABELS, t.status)}</td>
                      <td>
                        <span className="ltr-isolate" dir="ltr">
                          {t.support_ticket_id}
                        </span>
                      </td>
                      <td>{t.summary || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </AdminShell>
    </>
  );
}
