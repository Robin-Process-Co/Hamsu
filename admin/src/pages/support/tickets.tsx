import Head from "next/head";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/router";
import { AdminShell } from "../../components/AdminShell";
import { Button } from "../../components/ui/Button";
import records from "../../components/ui/Records.module.css";
import { Status, type StatusTone } from "../../components/ui/Status";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { SUPPORT_TICKET_STATUS_LABELS, SUPPORT_TICKET_TYPE_LABELS, adminLabel } from "../../lib/admin-labels";

type Ticket = {
  support_ticket_id: string;
  ticket_type: string;
  status: string;
  user_account_id: string | null;
  summary: string | null;
};

const STATUS_TONES: Record<string, StatusTone> = { open: "wait", under_review: "wait", resolved: "good", rejected: "bad" };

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
        {state === "loading" ? <p role="status">در حال بارگذاری…</p> : null}
        {state === "denied" ? (
          <StatusBanner tone="error">دسترسی مشاهده این صف برای حساب شما فعال نیست.</StatusBanner>
        ) : null}
        {state === "error" ? (
          <>
            <StatusBanner tone="error">دریافت تیکت‌ها ممکن نشد. چند لحظه دیگر دوباره تلاش کنید.</StatusBanner>
            <div>
              <Button variant="secondary" onClick={() => void load()}>تلاش دوباره</Button>
            </div>
          </>
        ) : null}
        {state === "ready" && tickets.length === 0 ? <p>تیکت بازی وجود ندارد.</p> : null}
        {state === "ready" && tickets.length > 0 ? (
          <div className={records.wrap} role="region" aria-label="جدول تیکت‌ها" tabIndex={0}>
            <table className={records.table} role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">موضوع</th>
                  <th role="columnheader" scope="col">وضعیت</th>
                  <th role="columnheader" scope="col">شناسهٔ تیکت</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {tickets.map((t) => (
                  <tr role="row" key={t.support_ticket_id} className={records.row}>
                    <td role="cell">
                      <span className={records.title}>{adminLabel(SUPPORT_TICKET_TYPE_LABELS, t.ticket_type)}</span>
                      {t.summary ? <span className={records.sub}><bdi>{t.summary}</bdi></span> : null}
                    </td>
                    <td role="cell">
                      <Status tone={STATUS_TONES[t.status] ?? "unsure"}>{adminLabel(SUPPORT_TICKET_STATUS_LABELS, t.status)}</Status>
                    </td>
                    <td role="cell"><bdi dir="ltr">{t.support_ticket_id}</bdi></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </AdminShell>
    </>
  );
}
