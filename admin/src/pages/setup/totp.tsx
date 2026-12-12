import Head from "next/head";
import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/router";

export default function SetupTotpPage() {
  const router = useRouter();
  const [secret, setSecret] = useState<string | null>(null);
  const [otpauthUrl, setOtpauthUrl] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void (async () => {
      const meRes = await fetch("/api/auth/me");
      if (!meRes.ok) {
        void router.replace("/login");
        return;
      }
      const me = await meRes.json();
      if (me.state === "setup_password") {
        void router.replace("/setup/password");
        return;
      }
      if (me.state === "active") {
        void router.replace("/");
        return;
      }
      const start = await fetch("/api/auth/setup/totp/start", { method: "POST" });
      const body = await start.json().catch(() => ({}));
      if (!start.ok) {
        setMessage(body.message || "شروع ثبت TOTP ناموفق بود.");
        return;
      }
      setSecret(body.secret);
      setOtpauthUrl(body.otpauthUrl);
    })();
  }, [router]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/auth/setup/totp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(body.message || "کد نامعتبر است. ثبت کامل نشد.");
        return;
      }
      // Setup complete; sign in again with password + TOTP for a full IdP session.
      await router.replace("/login");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Head>
        <title>ثبت TOTP · Hamsu Admin</title>
      </Head>
      <main dir="rtl" style={{ maxWidth: 560, margin: "3rem auto", padding: "0 1rem" }}>
        <h1>ثبت احراز هویت یک‌بارمصرف</h1>
        <p>
          نمایش اطلاعات ثبت به‌تنهایی ثبت را کامل نمی‌کند. باید یک کد معتبر تولیدشده از همین
          رمز را تأیید کنید.
        </p>
        {secret ? (
          <div style={{ background: "#f3f6f7", padding: "1rem", borderRadius: 6 }}>
            <p style={{ marginTop: 0 }}>
              کلید محرمانه (Base32):
              <code className="ltr" style={{ display: "block", marginTop: 6, direction: "ltr" }}>
                {secret}
              </code>
            </p>
            {otpauthUrl ? (
              <p style={{ fontSize: "0.85rem", wordBreak: "break-all", direction: "ltr" }}>
                {otpauthUrl}
              </p>
            ) : null}
          </div>
        ) : (
          <p>در حال آماده‌سازی…</p>
        )}
        <form onSubmit={onSubmit} style={{ display: "grid", gap: "0.75rem", marginTop: "1rem" }}>
          <label>
            کد شش‌رقمی
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric"
              pattern="\d{6}"
              required
              style={{ display: "block", width: "100%", marginTop: 4 }}
            />
          </label>
          <button type="submit" disabled={busy || !secret}>
            {busy ? "در حال تأیید…" : "تأیید و تکمیل راه‌اندازی"}
          </button>
        </form>
        {message ? <p role="alert">{message}</p> : null}
      </main>
    </>
  );
}
