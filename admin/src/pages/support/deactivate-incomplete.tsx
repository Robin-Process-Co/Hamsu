import Head from "next/head";
import { useEffect, useState } from "react";
import { useRouter } from "next/router";
import { AdminShell } from "../../components/AdminShell";
import { Panel, panelStyles } from "../../components/ui/Panel";
import { StatusBanner } from "../../components/ui/StatusBanner";

/**
 * §10 incomplete-registration deactivation — intentionally unavailable.
 * Not linked from primary navigation (no disabled placeholder in the sidebar).
 */
export default function DeactivateIncompletePage() {
  const router = useRouter();
  const [username, setUsername] = useState<string | null>(null);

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

  return (
    <>
      <Head>
        <title>ثبت‌نام ناقص · همسو ادمین</title>
      </Head>
      <AdminShell
        title="غیرفعال‌سازی ثبت‌نام ناقص"
        support="این عملیات عمداً در دسترس نیست تا شرایط بخش ۱۰ و مجوز D-124 قابل اعمال باشند."
        username={username}
      >
        <Panel>
          <StatusBanner tone="warning">
            این عملیات در حال حاضر در دسترس نیست و هیچ اقدام ارسالی ارائه نمی‌شود.
          </StatusBanner>
          <p className={panelStyles.body}>
            غیرفعال‌سازی ثبت‌نام ناقص باید مسدود بماند تا همهٔ شرایط واجدشرایطی بخش ۱۰
            (نداشتن تأیید کامل، تعهد، قرارداد یا سابقه مالی) قابل احراز باشد و مجوز
            تأییدشده (کلید فهرست مجوزهای D-124) قابل اعمال باشد.
          </p>
          <p className={panelStyles.muted}>
            یکپارچه‌سازی ناقص یا نتیجهٔ نامشخص واجدشرایطی به‌معنای اثبات بی‌تعهدی یا
            بی‌سابقه بودن حساب نیست. تیکت پشتیبانی به‌تنهایی مجوز غیرفعال‌سازی نمی‌دهد.
          </p>
          <p className={panelStyles.muted}>
            نقطهٔ پایانی{" "}
            <code className="ltr-isolate" dir="ltr">
              POST /api/v1/identity/support/registration/deactivate-incomplete
            </code>{" "}
            با{" "}
            <code className="ltr-isolate" dir="ltr">
              DEACTIVATION_UNAVAILABLE
            </code>{" "}
            (HTTP 503) پاسخ می‌دهد و وضعیت ثبت‌نام را تغییر نمی‌دهد.
          </p>
        </Panel>
      </AdminShell>
    </>
  );
}
