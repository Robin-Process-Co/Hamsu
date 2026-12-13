import Head from "next/head";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/router";
import { AdminShell } from "../../components/AdminShell";
import { Button } from "../../components/ui/Button";
import { Panel, panelStyles } from "../../components/ui/Panel";
import { StatusBanner } from "../../components/ui/StatusBanner";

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
  smtp_accepted: "پذیرش SMTP (نه تأیید صندوق ورودی)",
  smtp_unconfigured: "SMTP پیکربندی نشده",
  smtp_send_failed: "ارسال SMTP ناموفق",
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
  const [username, setUsername] = useState<string | null>(null);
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
      setUsername(me.username);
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
        <title>گزارش تحویل ایمیل ثبت‌نام · همسو ادمین</title>
      </Head>
      <AdminShell
        title="گزارش تحویل ایمیل ثبت‌نام"
        support="وضعیت تلاش‌های ارسال ایمیل تأیید ثبت‌نام. پذیرش SMTP به‌معنی تأیید ایمیل کاربر نیست. رمز OTP و اسرار SMTP اینجا نمایش داده نمی‌شوند."
        username={username}
        permissions={permissions}
      >
        {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
        <Panel title="تلاش‌های ارسال">
          <p className={panelStyles.muted}>
            موفقیت ارسال فقط نتیجهٔ سازوکار ارسال است (مثلاً پذیرش SMTP)، نه تحویل قطعی به
            صندوق ورودی و نه تأیید آدرس ایمیل. تأیید فقط پس از پذیرش OTP صحیح در برنامهٔ اصلی
            انجام می‌شود.
          </p>
          {loading ? (
            <p>در حال بارگذاری…</p>
          ) : items.length === 0 ? (
            <p className={panelStyles.body}>موردی برای نمایش نیست.</p>
          ) : (
            <div className="ltr-isolate" dir="ltr">
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.9rem" }}>
                <thead>
                  <tr>
                    <th style={{ textAlign: "right", padding: "0.5rem" }} dir="rtl">
                      زمان تلاش
                    </th>
                    <th style={{ textAlign: "right", padding: "0.5rem" }} dir="rtl">
                      ایمیل گیرنده
                    </th>
                    <th style={{ textAlign: "right", padding: "0.5rem" }} dir="rtl">
                      وضعیت ارسال
                    </th>
                    <th style={{ textAlign: "right", padding: "0.5rem" }} dir="rtl">
                      خطای ارسال (سانیتایز)
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((row) => (
                    <tr key={row.attemptId}>
                      <td style={{ padding: "0.5rem", verticalAlign: "top" }} dir="rtl">
                        {formatTs(row.attemptedAt)}
                      </td>
                      <td
                        style={{ padding: "0.5rem", verticalAlign: "top" }}
                        className="ltr-isolate"
                        dir="ltr"
                      >
                        {row.recipientEmail}
                      </td>
                      <td style={{ padding: "0.5rem", verticalAlign: "top" }} dir="rtl">
                        {STATUS_LABELS[row.status] || row.status}
                      </td>
                      <td style={{ padding: "0.5rem", verticalAlign: "top" }} dir="rtl">
                        {row.errorCode
                          ? `${row.errorCode}${row.errorDetail ? `: ${row.errorDetail}` : ""}`
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div style={{ display: "flex", gap: "0.75rem", marginTop: "1rem" }}>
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
              {total === 0 ? "۰ مورد" : `${offset + 1}–${Math.min(offset + PAGE_SIZE, total)} از ${total}`}
            </span>
          </div>
        </Panel>
      </AdminShell>
    </>
  );
}
