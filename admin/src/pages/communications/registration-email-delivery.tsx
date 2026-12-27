import Head from "next/head";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/router";
import { AdminShell } from "../../components/AdminShell";
import { Button } from "../../components/ui/Button";
import filters from "../../components/ui/FilterBar.module.css";
import records from "../../components/ui/Records.module.css";
import { Status, type StatusTone } from "../../components/ui/Status";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { formatAdminDateTime } from "../../lib/admin-date";

type Attempt = {
  attemptId: string;
  recipientEmail: string;
  attemptedAt: string;
  status: string;
  errorCode: string | null;
  errorDetail: string | null;
};

const PAGE_SIZE = 50;

const STATUS_LABELS: Record<string, string> = {
  smtp_accepted: "ارسال‌شده",
  smtp_unconfigured: "تنظیمات ایمیل ثبت نشده",
  smtp_send_failed: "ارسال ناموفق",
};
const STATUS_TONES: Record<string, StatusTone> = { smtp_accepted: "good", smtp_unconfigured: "bad", smtp_send_failed: "bad" };

/**
 * D-133 registration verification-email delivery report.
 * Does not verify email, show OTPs, or manage SMTP.
 */
export default function RegistrationEmailDeliveryPage() {
  const router = useRouter();
  const [items, setItems] = useState<Attempt[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (nextOffset: number) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/communications/registration-email-delivery?limit=${PAGE_SIZE}&offset=${nextOffset}`,
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(
          `خواندن گزارش ممکن نشد (${res.status}).`,
        );
        setItems([]);
        setTotal(0);
        return;
      }
      setItems((body.items as Attempt[]) || []);
      setTotal(Number(body.total) || 0);
      setOffset(nextOffset);
    } catch {
      setError("خواندن گزارش ممکن نشد. چند لحظه دیگر دوباره تلاش کنید.");
    } finally {
      setLoading(false);
    }
  }, []);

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
      const perms = Array.isArray(me.permissions) ? (me.permissions as string[]) : [];
      if (!perms.includes("registration_email_delivery:view")) {
        setError("حساب شما مجوز «مشاهدهٔ گزارش ارسال ایمیل» را ندارد.");
        setLoading(false);
        return;
      }
      await load(0);
    })();
  }, [router, load]);

  return (
    <>
      <Head>
        <title>گزارش ارسال ایمیل · همسو ادمین</title>
      </Head>
      <AdminShell
        title="گزارش ارسال ایمیل"
        support="ایمیل‌های تأیید ثبت‌نام. «ارسال‌شده» یعنی سرور ایمیل پیام را پذیرفته است، نه اینکه کاربر آن را دیده باشد."
      >
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        {loading ? (
          <p role="status">در حال بارگذاری…</p>
        ) : error ? null : items.length === 0 ? (
          <p>هنوز ایمیل تأییدی ارسال نشده است.</p>
        ) : (
          <div className={records.wrap} role="region" aria-label="جدول تلاش‌های ارسال" tabIndex={0}>
            <table className={records.table} role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">گیرنده</th>
                  <th role="columnheader" scope="col">نتیجه</th>
                  <th role="columnheader" scope="col">زمان</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {items.map((row) => (
                  <tr role="row" key={row.attemptId} className={records.row}>
                    <td role="cell"><span className={records.title}><bdi dir="ltr">{row.recipientEmail}</bdi></span></td>
                    <td role="cell">
                      <Status tone={STATUS_TONES[row.status] ?? "unsure"}>{STATUS_LABELS[row.status] || "وضعیت دیگر"}</Status>
                      {row.errorCode ? (
                        <span className={records.sub}>
                          خطای ثبت‌شده: <bdi dir="ltr">{`${row.errorCode}${row.errorDetail ? `: ${row.errorDetail}` : ""}`}</bdi>
                        </span>
                      ) : null}
                    </td>
                    <td role="cell">{formatAdminDateTime(row.attemptedAt, { seconds: true })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {error ? null : (
          <div className={filters.foot}>
            <span>
              {total === 0
                ? "۰ مورد"
                : `${(offset + 1).toLocaleString("fa-IR")} تا ${Math.min(offset + PAGE_SIZE, total).toLocaleString("fa-IR")} از ${total.toLocaleString("fa-IR")}`}
            </span>
            {total > PAGE_SIZE ? (
              <div className={filters.pages}>
                <Button variant="secondary" disabled={loading || offset <= 0} onClick={() => void load(Math.max(0, offset - PAGE_SIZE))}>قبلی</Button>
                <Button variant="secondary" disabled={loading || offset + PAGE_SIZE >= total} onClick={() => void load(offset + PAGE_SIZE)}>بعدی</Button>
              </div>
            ) : null}
          </div>
        )}
      </AdminShell>
    </>
  );
}
