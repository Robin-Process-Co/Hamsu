import Head from "next/head";
import { FormEvent, useState } from "react";
import { useRouter } from "next/router";
import styles from "../components/AdminShell.module.css";

export default function AdminLoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState("hamsuadmin");
  const [password, setPassword] = useState("");
  const [totp, setTotp] = useState("");
  const [needTotp, setNeedTotp] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username,
          password,
          totp: totp || undefined,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (body.code === "TOTP_REQUIRED") {
          setNeedTotp(true);
          setMessage("Enter the authenticator code to continue.");
        } else {
          setMessage(body.message || "Sign-in failed");
        }
        return;
      }
      if (body.state === "setup_password") {
        await router.replace("/setup/password");
        return;
      }
      if (body.state === "setup_totp") {
        await router.replace("/setup/totp");
        return;
      }
      await router.replace("/");
    } catch {
      setMessage("Admin authentication service is unavailable.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Head>
        <title>ورود مدیر · Hamsu Admin</title>
      </Head>
      <main
        dir="rtl"
        style={{
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          background: "linear-gradient(160deg, #0d3547 0%, #1f7a6c 55%, #f3f6f7 55%)",
          padding: "1.5rem",
          fontFamily: '"Segoe UI", Tahoma, sans-serif',
        }}
      >
        <form
          onSubmit={onSubmit}
          style={{
            width: "min(420px, 100%)",
            background: "#fff",
            padding: "1.75rem",
            borderRadius: 8,
            boxShadow: "0 12px 40px rgba(13,53,71,0.18)",
            display: "grid",
            gap: "0.85rem",
          }}
        >
          <div>
            <div className={styles.brand} style={{ color: "#0d3547" }}>
              Hamsu Admin
            </div>
            <h1 style={{ margin: "0.5rem 0 0", fontSize: "1.35rem" }}>ورود مدیر ارشد</h1>
            <p style={{ margin: "0.35rem 0 0", color: "#445" }}>
              احراز هویت از طریق IdP جداگانه ادمین. توکن‌های پلتفرم اصلی پذیرفته نمی‌شوند.
            </p>
          </div>
          <label>
            نام کاربری
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              autoComplete="username"
              style={{ display: "block", width: "100%", marginTop: 4, padding: "0.55rem" }}
            />
          </label>
          <label>
            رمز عبور
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
              style={{ display: "block", width: "100%", marginTop: 4, padding: "0.55rem" }}
            />
          </label>
          {needTotp ? (
            <label>
              کد یک‌بارمصرف (TOTP)
              <input
                value={totp}
                onChange={(e) => setTotp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                inputMode="numeric"
                pattern="\d{6}"
                autoComplete="one-time-code"
                style={{ display: "block", width: "100%", marginTop: 4, padding: "0.55rem" }}
              />
            </label>
          ) : null}
          <button type="submit" disabled={busy} style={{ padding: "0.7rem", cursor: "pointer" }}>
            {busy ? "در حال ورود…" : "ورود"}
          </button>
          {message ? (
            <p role="alert" style={{ margin: 0, color: "#8a1f1f" }}>
              {message}
            </p>
          ) : null}
        </form>
      </main>
    </>
  );
}
