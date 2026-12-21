import Head from "next/head";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/router";
import { AdminShell } from "../../components/AdminShell";
import { Button } from "../../components/ui/Button";
import { Panel, panelStyles } from "../../components/ui/Panel";
import { StatusBanner } from "../../components/ui/StatusBanner";
import styles from "../../components/ui/Collection.module.css";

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

function formatTs(iso: string): string {
  try {
    return new Intl.DateTimeFormat("fa-IR", {
      dateStyle: "medium",
      timeStyle: "medium",
      timeZone: "Asia/Tehran",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

/**
 * D-133 registration verification-email delivery report.
 * Does not verify email, show OTPs, or manage SMTP.
 */
export default function RegistrationEmailDeliveryPage() {
  const router = useRouter();
  const [permissions, setPermissions] = useState<string[]>([]);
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
          typeof body.message === "string"
            ? body.message
            : `بارگذاری گزارش ممکن نشد (${res.status})`,
        );
        setItems([]);
        setTotal(0);
        return;
      }
      setItems((body.items as Attempt[]) || []);
      setTotal(Number(body.total) || 0);
      setOffset(nextOffset);
    } catch {
      setError("رابط گزارش در دسترس نیست.");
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
      setPermissions(perms);
      if (!perms.includes("registration_email_delivery:view")) {
        setError("مجوز registration_email_delivery:view برای این حساب موجود نیست.");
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
        support="وضعیت ارسال ایمیل‌های تأیید ثبت‌نام."
      >
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        <Panel title="تلاش‌های ارسال">
          <p className={panelStyles.muted}>
            «ارسال‌شده» یعنی سرور ایمیل پیام را پذیرفته است؛ ایمیل کاربر فقط پس از واردکردن کد
            تأیید در برنامهٔ همسو تأیید می‌شود.
          </p>
          {loading ? (
            <p>در حال بارگذاری…</p>
          ) : items.length === 0 ? (
            <p className={panelStyles.body}>موردی برای نمایش نیست.</p>
          ) : (
            <div className={styles.tableWrap} role="region" aria-label="جدول تلاش‌های ارسال" tabIndex={0}>
              <table className={styles.table}>
                <caption className="visually-hidden">تلاش‌های ارسال ایمیل تأیید ثبت‌نام</caption>
                <thead>
                  <tr>
                    <th scope="col">زمان</th>
                    <th scope="col">گیرنده</th>
                    <th scope="col">وضعیت</th>
                    <th scope="col">خطا</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((row) => (
                    <tr key={row.attemptId}>
                      <td>{formatTs(row.attemptedAt)}</td>
                      <td>
                        <bdi className="ltr-isolate" dir="ltr">
                          {row.recipientEmail}
                        </bdi>
                      </td>
                      <td>{STATUS_LABELS[row.status] || "وضعیت دیگر"}</td>
                      <td>
                        {row.errorCode ? (
                          <bdi className="ltr-isolate" dir="ltr">
                            {`${row.errorCode}${row.errorDetail ? `: ${row.errorDetail}` : ""}`}
                          </bdi>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className={styles.pager}>
            <Button
              type="button"
              variant="secondary"
              disabled={loading || offset <= 0}
              onClick={() => void load(Math.max(0, offset - PAGE_SIZE))}
            >
              قبلی
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={loading || offset + PAGE_SIZE >= total}
              onClick={() => void load(offset + PAGE_SIZE)}
            >
              بعدی
            </Button>
            <span className={panelStyles.muted}>
              {total === 0
                ? "۰ مورد"
                : `${(offset + 1).toLocaleString("fa-IR")}–${Math.min(offset + PAGE_SIZE, total).toLocaleString("fa-IR")} از ${total.toLocaleString("fa-IR")}`}
            </span>
          </div>
        </Panel>
      </AdminShell>
    </>
  );
}
