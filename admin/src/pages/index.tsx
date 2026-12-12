import Head from "next/head";
import { useEffect, useState } from "react";
import { useRouter } from "next/router";
import { AdminShell } from "../components/AdminShell";
import { rejectMainTokenOnAdmin } from "../lib/token-guard";

/**
 * Authenticated Admin landing shell after D-130 setup completes.
 * Does not invent metrics, SMTP UI, or unapproved business workflows.
 */
export default function AdminHome() {
  const router = useRouter();
  const [username, setUsername] = useState<string | null>(null);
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
      setReady(true);
    })();
  }, [router]);

  async function onLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    void router.replace("/login");
  }

  const rejectsMainSample = rejectMainTokenOnAdmin({
    iss: "http://localhost:8080/realms/hamsu-main",
    azp: "hamsu-pwa",
  });

  if (!ready) {
    return (
      <main dir="rtl" style={{ padding: "2rem" }}>
        در حال بررسی نشست…
      </main>
    );
  }

  return (
    <>
      <Head>
        <title>Hamsu Admin Panel</title>
      </Head>
      <AdminShell title="نمای کلی پشتیبانی">
        <p>
          خوش آمدید، <strong>{username}</strong>. راه‌اندازی اولیه کامل شده است. این صفحه
          پوستهٔ احراز هویت‌شده پنل ادمین است و گردش‌کارهای تأییدنشده را اختراع نمی‌کند.
        </p>
        <p>
          Incomplete-registration deactivation remains unavailable until Section 10 eligibility
          and D-124 authorization can all be enforced. Admin operator scenarios beyond bootstrap
          and server-operated recovery remain incomplete.
        </p>
        <pre
          style={{
            background: "#e8eef1",
            padding: "1rem",
            overflow: "auto",
            fontSize: "0.85rem",
            direction: "ltr",
          }}
        >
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
        <button type="button" onClick={onLogout} style={{ marginTop: "1rem" }}>
          خروج
        </button>
      </AdminShell>
    </>
  );
}
