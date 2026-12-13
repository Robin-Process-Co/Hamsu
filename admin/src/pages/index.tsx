import Head from "next/head";
import { useEffect, useState } from "react";
import { useRouter } from "next/router";
import { AdminShell } from "../components/AdminShell";
import { Panel, panelStyles } from "../components/ui/Panel";
import { rejectMainTokenOnAdmin } from "../lib/token-guard";

/**
 * Authenticated Admin landing shell after D-130 setup completes.
 * Landing shell after D-130 setup. SMTP lives under Communications when smtp:manage is granted.
 */
export default function AdminHome() {
  const router = useRouter();
  const [username, setUsername] = useState<string | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/auth/me");
      if (!res.ok) {
        void router.replace("/login");
        return;
      }
      const me = await res.json();
      if (me.state === "setup_password") {
        void router.replace("/setup/password");
        return;
      }
      if (me.state === "setup_totp") {
        void router.replace("/setup/totp");
        return;
      }
      setUsername(me.username);
      setPermissions(Array.isArray(me.permissions) ? me.permissions : []);
      setReady(true);
    })();
  }, [router]);

  const rejectsMainSample = rejectMainTokenOnAdmin({
    iss: "http://localhost:8080/realms/hamsu-main",
    azp: "hamsu-pwa",
  });

  if (!ready) {
    return (
      <main dir="rtl" lang="fa" style={{ padding: "var(--space-7)" }}>
        در حال بررسی نشست…
      </main>
    );
  }

  return (
    <>
      <Head>
        <title>نمای کلی · همسو ادمین</title>
      </Head>
      <AdminShell
        title="نمای کلی"
        support="پوستهٔ احراز هویت‌شده پنل ادمین پس از تکمیل راه‌اندازی. گردش‌کارهای تأییدنشده در این صفحه اختراع نمی‌شوند."
        username={username}
        permissions={permissions}
      >
        <Panel title="وضعیت نشست">
          <p className={panelStyles.body}>
            خوش آمدید،{" "}
            <strong className="ltr-isolate" dir="ltr">
              {username}
            </strong>
            . راه‌اندازی اولیه کامل شده است.
          </p>
          <p className={panelStyles.muted}>
            غیرفعال‌سازی ثبت‌نام ناقص تا تعیین شرایط بخش ۱۰ و مجوز D-124 در دسترس نیست.
            سایر سناریوهای عملیاتی ادمین همچنان ناقص‌اند.
          </p>
        </Panel>
        <Panel title="جداسازی صفحهٔ هویت">
          <pre className={[panelStyles.pre, "ltr-isolate"].join(" ")} dir="ltr">
            {JSON.stringify(
              {
                plane: "admin",
                rejectMainKeycloak: true,
                rejectsMainSample,
                setupComplete: true,
              },
              null,
              2,
            )}
          </pre>
        </Panel>
      </AdminShell>
    </>
  );
}
