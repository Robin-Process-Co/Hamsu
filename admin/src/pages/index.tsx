import Head from "next/head";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/router";
import { AdminShell } from "../components/AdminShell";
import { Panel, panelStyles } from "../components/ui/Panel";
import { StatusBanner } from "../components/ui/StatusBanner";
import { visibleAdminNavItems } from "../lib/admin-nav";

/**
 * Authenticated Admin landing after D-130 setup (admin-menu.md §3.1.1).
 * KPI widgets remain Proposed/OPEN — this page does not invent metrics.
 */
export default function AdminHome() {
  const router = useRouter();
  const [username, setUsername] = useState<string | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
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
        setIsSuperAdmin(me.isSuperAdmin === true);
        setReady(true);
      } catch {
        setError("بارگذاری نشست ادمین ممکن نشد.");
        setReady(true);
      }
    })();
  }, [router]);

  if (!ready) {
    return (
      <main dir="rtl" lang="fa" style={{ padding: "var(--space-7)" }}>
        در حال بررسی نشست…
      </main>
    );
  }

  if (error) {
    return (
      <main dir="rtl" lang="fa" style={{ padding: "var(--space-7)" }}>
        <StatusBanner tone="error">{error}</StatusBanner>
      </main>
    );
  }

  const workspaces = visibleAdminNavItems({
    permissions,
    isSuperAdmin,
  }).filter((item) => item.href !== "/");

  return (
    <>
      <Head>
        <title>صفحه اصلی پنل · همسو ادمین</title>
      </Head>
      <AdminShell
        title="صفحه اصلی پنل"
        support="ورود به فضاهای کاری تأییدشده پس از تکمیل راه‌اندازی. ویجت‌های شاخص عملکرد هنوز تصویب نشده‌اند."
        username={username}
        permissions={permissions}
        isSuperAdmin={isSuperAdmin}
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
            ورود تعاملی اپراتور غیر مدیر ارشد همچنان مسدود است.
          </p>
        </Panel>
        <Panel title="فضاهای کاری مجاز">
          {workspaces.length === 0 ? (
            <p className={panelStyles.muted}>
              برای این حساب، فضای کاری عملیاتی دیگری در ناوبری زنده مجاز نیست.
            </p>
          ) : (
            <ul className={panelStyles.body} style={{ margin: 0, paddingInlineStart: "1.25rem" }}>
              {workspaces.map((item) => (
                <li key={item.href}>
                  <Link href={item.href}>{item.label}</Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </AdminShell>
    </>
  );
}
