import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/router";
import { AuthLayout } from "../../components/AuthLayout";
import { Button } from "../../components/ui/Button";
import { TextInput } from "../../components/ui/Field";
import { StatusBanner } from "../../components/ui/StatusBanner";

type LoginStep = "credentials" | "totp";

const AUTH_FETCH: RequestInit = { credentials: "same-origin" };

function loginErrorMessage(body: {
  code?: string;
  message?: string;
}, step: LoginStep): string {
  if (typeof body.message === "string" && body.message.trim()) {
    return body.message;
  }
  switch (body.code) {
    case "CHALLENGE_REQUIRED":
      return "جلسه تأیید دو مرحله‌ای یافت نشد. دوباره از مرحله نام کاربری شروع کنید.";
    case "CHALLENGE_EXPIRED":
      return "مهلت تأیید دو مرحله‌ای به پایان رسیده است. دوباره وارد شوید.";
    case "CHALLENGE_CONSUMED":
      return "این مرحله ورود دیگر معتبر نیست. دوباره وارد شوید.";
    case "INVALID_TOTP":
      return "کد تایید دو مرحله‌ای نادرست است.";
    case "INVALID_CREDENTIALS":
      return "نام کاربری یا کلمه عبور نادرست است.";
    case "SETUP_REQUIRED":
      return "راه‌اندازی حساب در سامانه هویت ادمین ناقص است.";
    case "VALIDATION":
      return step === "totp"
        ? "کد تایید دو مرحله‌ای الزامی است."
        : "نام کاربری و کلمه عبور الزامی است.";
    default:
      return step === "totp"
        ? "کد تایید دو مرحله‌ای پذیرفته نشد."
        : "ورود انجام نشد. لطفاً اطلاعات را بررسی کنید.";
  }
}

export default function AdminLoginPage() {
  const router = useRouter();
  const [step, setStep] = useState<LoginStep>("credentials");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [totp, setTotp] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function showCredentials(error?: string) {
    setStep("credentials");
    setTotp("");
    setPassword("");
    setMessage(error || null);
  }

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/auth/challenge", AUTH_FETCH);
      const body = await res.json().catch(() => ({}));
      if (body.active) {
        setStep("totp");
        if (body.username) setUsername(String(body.username));
        if (router.pathname !== "/login/totp") {
          void router.replace("/login/totp", undefined, { shallow: true });
        }
        return;
      }
      if (router.pathname === "/login/totp") {
        showCredentials();
        void router.replace("/login");
      }
    })();
  }, [router]);

  async function resumeCredentialsStep() {
    await fetch("/api/auth/challenge", { ...AUTH_FETCH, method: "DELETE" });
    showCredentials();
  }

  async function confirmChallengeActive(): Promise<boolean> {
    const res = await fetch("/api/auth/challenge", AUTH_FETCH);
    const body = await res.json().catch(() => ({}));
    if (body.active) {
      if (body.username) setUsername(String(body.username));
      return true;
    }
    return false;
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const payload =
        step === "credentials"
          ? { username, password }
          : { totp };

      const res = await fetch("/api/auth/login", {
        ...AUTH_FETCH,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));

      if (!res.ok) {
        const code = typeof body.code === "string" ? body.code : "";
        if (
          step === "totp" &&
          (code === "CHALLENGE_REQUIRED" ||
            code === "CHALLENGE_EXPIRED" ||
            code === "CHALLENGE_CONSUMED")
        ) {
          showCredentials(loginErrorMessage(body, step));
          void router.replace("/login");
          return;
        }
        setMessage(loginErrorMessage(body, step));
        return;
      }

      if (body.require_totp) {
        setPassword("");
        setTotp("");
        // Cookie must be readable before the TOTP step; otherwise UI and server diverge.
        const active = await confirmChallengeActive();
        if (!active) {
          showCredentials(
            "نشست تأیید دو مرحله‌ای برقرار نشد. دوباره وارد شوید و در صورت تکرار از مرورگر دیگری استفاده کنید.",
          );
          void router.replace("/login");
          return;
        }
        setStep("totp");
        if (body.username) setUsername(String(body.username));
        void router.replace("/login/totp", undefined, { shallow: true });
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
      setMessage("سامانه احراز هویت ادمین در حال حاضر در دسترس نیست.");
    } finally {
      setBusy(false);
    }
  }

  const onTotpRoute = router.pathname === "/login/totp" || step === "totp";

  return (
    <AuthLayout
      documentTitle="ورود · همسو ادمین"
      title="ورود به پنل مدیریت"
      support={
        onTotpRoute
          ? "برای تکمیل ورود، کد شش‌رقمی تولیدشده در برنامه احراز هویت خود را وارد کنید."
          : "ورود فقط از طریق حساب مدیر در سامانه هویت جداگانه ادمین انجام می‌شود."
      }
    >
      <form onSubmit={onSubmit} style={{ display: "grid", gap: "var(--space-4)" }}>
        {step === "credentials" ? (
          <>
            <TextInput
              label="نام کاربری"
              name="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              ltr
            />
            <TextInput
              label="کلمه عبور"
              name="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
            />
            <Button type="submit" variant="primary" block disabled={busy}>
              {busy ? "در حال بررسی…" : "ادامه"}
            </Button>
          </>
        ) : (
          <>
            {username ? (
              <p className="ltr-isolate" style={{ margin: 0, color: "var(--text-secondary)", font: "var(--font-support)" }} dir="ltr">
                {username}
              </p>
            ) : null}
            <TextInput
              label="کد تایید دو مرحله‌ای"
              name="totp"
              value={totp}
              onChange={(e) => setTotp(e.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric"
              pattern="\d{6}"
              required
              autoComplete="one-time-code"
              autoFocus
              ltr
            />
            <Button type="submit" variant="primary" block disabled={busy || totp.length !== 6}>
              {busy ? "در حال تأیید…" : "تأیید و ورود"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              block
              disabled={busy}
              onClick={() => void resumeCredentialsStep().then(() => router.replace("/login"))}
            >
              بازگشت به مرحله قبل
            </Button>
          </>
        )}
        {message ? <StatusBanner tone="error">{message}</StatusBanner> : null}
      </form>
    </AuthLayout>
  );
}
