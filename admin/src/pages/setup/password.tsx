import Head from "next/head";
import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/router";

export default function SetupPasswordPage() {
  const router = useRouter();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/auth/me");
      if (!res.ok) {
        void router.replace("/login");
        return;
      }
      const me = await res.json();
      if (me.state === "setup_totp") void router.replace("/setup/totp");
      if (me.state === "active") void router.replace("/");
    })();
  }, [router]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setMessage(null);
    if (newPassword !== confirm) {
      setMessage("رمز جدید و تکرار آن یکسان نیستند.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/auth/setup/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(body.message || "تغییر رمز انجام نشد.");
        return;
      }
      await router.replace("/setup/totp");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Head>
        <title>تغییر رمز · Hamsu Admin</title>
      </Head>
      <main dir="rtl" style={{ maxWidth: 480, margin: "3rem auto", padding: "0 1rem" }}>
        <h1>تغییر رمز عبور الزامی</h1>
        <p>قبل از دسترسی به پنل، باید رمز اولیه را تغییر دهید. رمز قبلی پس از موفقیت نامعتبر می‌شود.</p>
        <form onSubmit={onSubmit} style={{ display: "grid", gap: "0.75rem" }}>
          <label>
            رمز فعلی
            <input
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              required
              style={{ display: "block", width: "100%", marginTop: 4 }}
            />
          </label>
          <label>
            رمز جدید
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
              minLength={8}
              style={{ display: "block", width: "100%", marginTop: 4 }}
            />
          </label>
          <label>
            تکرار رمز جدید
            <input
              type="password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              required
              minLength={8}
              style={{ display: "block", width: "100%", marginTop: 4 }}
            />
          </label>
          <button type="submit" disabled={busy}>
            {busy ? "در حال ذخیره…" : "ادامه"}
          </button>
        </form>
        {message ? <p role="alert">{message}</p> : null}
      </main>
    </>
  );
}
