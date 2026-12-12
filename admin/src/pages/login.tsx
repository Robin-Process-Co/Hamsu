import { FormEvent, useState } from "react";
import { useRouter } from "next/router";
import { AuthLayout } from "../components/AuthLayout";
import { Button } from "../components/ui/Button";
import { TextInput } from "../components/ui/Field";
import { StatusBanner } from "../components/ui/StatusBanner";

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
          setMessage("کد یک‌بارمصرف احراز هویت را وارد کنید.");
        } else {
          setMessage(body.message || "ورود ناموفق بود.");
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
      setMessage("سرویس احراز هویت ادمین در دسترس نیست.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout
      documentTitle="ورود مدیر · همسو"
      title="ورود مدیر ارشد"
      support="احراز هویت از طریق IdP جداگانه ادمین. توکن‌های پلتفرم اصلی پذیرفته نمی‌شوند."
    >
      <form onSubmit={onSubmit} style={{ display: "grid", gap: "var(--space-4)" }}>
        <TextInput
          label="نام کاربری"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          required
          autoComplete="username"
          ltr
        />
        <TextInput
          label="رمز عبور"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          autoComplete="current-password"
        />
        {needTotp ? (
          <TextInput
            label="کد یک‌بارمصرف (TOTP)"
            value={totp}
            onChange={(e) => setTotp(e.target.value.replace(/\D/g, "").slice(0, 6))}
            inputMode="numeric"
            pattern="\d{6}"
            autoComplete="one-time-code"
            ltr
          />
        ) : null}
        <Button type="submit" variant="primary" block disabled={busy}>
          {busy ? "در حال ورود…" : "ورود"}
        </Button>
        {message ? <StatusBanner tone="error">{message}</StatusBanner> : null}
      </form>
    </AuthLayout>
  );
}
