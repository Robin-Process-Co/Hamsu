import Head from "next/head";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/router";
import { AdminShell } from "../../components/AdminShell";
import { Button } from "../../components/ui/Button";
import { Panel, panelStyles } from "../../components/ui/Panel";
import { StatusBanner } from "../../components/ui/StatusBanner";

type Ticket = {
  support_ticket_id: string;
  ticket_type: string;
  status: string;
  user_account_id: string | null;
  summary: string | null;
};

const STATUS_LABELS: Record<string, string> = {
  open: "باز",
  under_review: "در حال بررسی",
};

type LoadState = "loading" | "ready" | "error" | "denied";

/**
 * Identity discrepancy / support ticket queue.
 * Loads with the signed-in Admin session through the support BFF; no credential is typed
 * on this page. Identity-service stays the authority on who may read the queue.
 */
export default function SupportTicketsPage() {
  const router = useRouter();
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [state, setState] = useState<LoadState>("loading");

  const load = useCallback(async () => {
    setState("loading");
    try {
      const res = await fetch("/api/support/tickets", { cache: "no-store" });
      if (res.status === 401) {
        void router.replace("/login");
        return;
      }
      if (res.status === 403) {
        setTickets([]);
        setState("denied");
        return;
      }
      if (!res.ok) throw new Error("support_unavailable");
      const body = (await res.json()) as { tickets?: Ticket[] };
      setTickets(body.tickets || []);
      setState("ready");
    } catch {
      setTickets([]);
      setState("error");
    }
  }, [router]);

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
      await load();
    })();
  }, [router, load]);

  return (
    <>
      <Head>
        <title>اختلافات هویت · همسو ادمین</title>
      </Head>
      <AdminShell
        title="اختلافات هویت"
        support="تیکت‌های باز مربوط به تعارض شناسه‌ها. تیکت به‌تنهایی مجوز غیرفعال‌سازی یا جایگزینی ایمیل نمی‌دهد."
      >
        <Panel title="تیکت‌های باز">
          {state === "loading" ? (
            <p className={panelStyles.muted} role="status">در حال بارگذاری تیکت‌ها…</p>
          ) : null}
          {state === "denied" ? (
            <StatusBanner tone="error">دسترسی مشاهده این صف برای حساب شما فعال نیست.</StatusBanner>
          ) : null}
          {state === "error" ? (
            <>
              <StatusBanner tone="error">دریافت تیکت‌ها ممکن نشد. چند لحظه دیگر دوباره تلاش کنید.</StatusBanner>
              <Button type="button" variant="secondary" onClick={() => void load()}>
                تلاش دوباره
              </Button>
            </>
          ) : null}
          {state === "ready" && tickets.length === 0 ? (
            <p className={panelStyles.muted}>موردی برای نمایش نیست.</p>
          ) : null}
          {state === "ready" && tickets.length > 0 ? (
            <div className={panelStyles.tableScroll} role="region" aria-label="جدول تیکت‌ها" tabIndex={0}>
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
                      <td>
                        <bdi dir="ltr">{t.ticket_type}</bdi>
                      </td>
                      <td>{STATUS_LABELS[t.status] ?? "وضعیت دیگر"}</td>
                      <td>
                        <bdi dir="ltr">{t.support_ticket_id}</bdi>
                      </td>
                      <td>{t.summary ? <bdi>{t.summary}</bdi> : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </Panel>
      </AdminShell>
    </>
  );
}
