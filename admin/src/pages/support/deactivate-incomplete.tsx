import Head from "next/head";
import { useEffect } from "react";
import { useRouter } from "next/router";
import { AdminShell } from "../../components/AdminShell";
import { RecordSection, Settings } from "../../components/ui/Record";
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
      <AdminShell title="غیرفعال‌سازی ثبت‌نام ناقص">
        <Settings>
          <StatusBanner tone="warning">این عملیات هنوز فعال نشده است و از این صفحه هیچ تغییری در حساب‌ها انجام نمی‌شود.</StatusBanner>
          <RecordSection
            title="چه زمانی فعال می‌شود"
            note="وقتی بتوان بررسی کرد که حساب هیچ تأیید کامل، تعهد، قرارداد یا سابقهٔ مالی ندارد و مجوز انجام آن هم تعریف شده باشد."
          />
          <RecordSection
            title="تا آن زمان"
            note="نامشخص بودن این شرایط به‌معنای نبودِ تعهد یا سابقه نیست. تیکت پشتیبانی به‌تنهایی اجازهٔ غیرفعال‌سازی نمی‌دهد."
          />
        </Settings>
      </AdminShell>
    </>
  );
}
