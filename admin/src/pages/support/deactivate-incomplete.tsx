import Head from "next/head";
import { useEffect } from "react";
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

  return (
    <>
      <Head>
        <title>ثبت‌نام ناقص · همسو ادمین</title>
      </Head>
      <AdminShell
        title="غیرفعال‌سازی ثبت‌نام ناقص"
        support="این عملیات فعلاً در دسترس نیست."
      >
        <Panel>
          <StatusBanner tone="warning">
            غیرفعال‌سازی ثبت‌نام ناقص هنوز فعال نشده است و از این صفحه هیچ تغییری در حساب‌ها انجام نمی‌شود.
          </StatusBanner>
          <p className={panelStyles.body}>
            این عملیات فقط زمانی فعال می‌شود که بتوان بررسی کرد حساب هیچ تأیید کامل، تعهد، قرارداد یا سابقه
            مالی ندارد و مجوز انجام آن تعریف شده باشد.
          </p>
          <p className={panelStyles.muted}>
            نامشخص بودن این شرایط به‌معنای نبودِ تعهد یا سابقه نیست. تیکت پشتیبانی به‌تنهایی مجوز غیرفعال‌سازی نمی‌دهد.
          </p>
        </Panel>
      </AdminShell>
    </>
  );
}
