import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/router";
import { AuthLayout } from "../../components/AuthLayout";
import { Button } from "../../components/ui/Button";
import { TextInput } from "../../components/ui/Field";
import { StatusBanner } from "../../components/ui/StatusBanner";

type LoginStep = "credentials" | "totp";

export default function AdminLoginPage() {
  const router = useRouter();
  const [step, setStep] = useState<LoginStep>("credentials");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [totp, setTotp] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [oidcEnabled, setOidcEnabled] = useState(false);

  useEffect(() => {
    void fetch("/api/auth/oidc/mode")
      .then((res) => res.json())
      .then((body) => setOidcEnabled(Boolean(body.enabled)))
      .catch(() => setOidcEnabled(false));
  }, []);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/auth/challenge");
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
        void router.replace("/login");
      }
    })();
  }, [router]);

  async function resumeCredentialsStep() {
    setMessage(null);
    setTotp("");
    await fetch("/api/auth/challenge", { method: "DELETE" });
    setStep("credentials");
    setPassword("");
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
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));

      if (!res.ok) {
        setMessage(
          body.message ||
            (step === "totp"
              ? "کد تایید دو مرحله‌ای پذیرفته نشد."
              : "ورود انجام نشد. لطفاً اطلاعات را بررسی کنید."),
        );
        return;
      }

      if (body.require_totp) {
        setStep("totp");
        setTotp("");
        setPassword("");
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
      {step === "credentials" && oidcEnabled ? (
        <button
          type="button"
          data-testid="admin-oidc-start"
          disabled={busy}
          onClick={() => {
            void (async () => {
              setBusy(true);
              setMessage(null);
              try {
                const res = await fetch("/api/auth/oidc/start", {
                  credentials: "same-origin",
                });
                const body = await res.json().catch(() => ({}));
                if (!res.ok || !body.authorizationUrl) {
                  setMessage("سامانه احراز هویت ادمین در حال حاضر در دسترس نیست.");
                  return;
                }
                window.location.assign(String(body.authorizationUrl));
              } catch {
                setMessage("سامانه احراز هویت ادمین در حال حاضر در دسترس نیست.");
              } finally {
                setBusy(false);
              }
            })();
          }}
        >
          ورود با سامانه هویت ادمین
        </button>
      ) : null}
      <form onSubmit={onSubmit} style={{ display: "grid", gap: "var(--space-4)" }}>
        {step === "credentials" && !oidcEnabled ? (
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
