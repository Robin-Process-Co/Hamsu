import { FormEvent, useEffect, useRef, useState } from "react";
import { useRouter } from "next/router";
import { AuthLayout } from "../../components/AuthLayout";
import { Button } from "../../components/ui/Button";
import { TextInput } from "../../components/ui/Field";
import { StatusBanner } from "../../components/ui/StatusBanner";
import {
  isCompleteTotpCode,
  normalizeOtpInput,
} from "../../lib/otp-digits";
import { parseLoginChallengeId } from "../../lib/login-challenge-id";

type LoginStep = "credentials" | "totp";

const AUTH_FETCH: RequestInit = { credentials: "same-origin" };

function loginErrorMessage(
  body: {
    code?: string;
    message?: string;
  },
  step: LoginStep,
): string {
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
      return "نام کاربری یا رمز عبور نادرست است.";
    case "SETUP_REQUIRED":
      return "راه‌اندازی حساب در سامانه هویت ادمین ناقص است.";
    case "IDP_UNAVAILABLE":
      return "سامانه احراز هویت ادمین در حال حاضر در دسترس نیست.";
    case "VALIDATION":
      return step === "totp"
        ? "کد تایید دو مرحله‌ای الزامی است."
        : "نام کاربری و رمز عبور الزامی است.";
    default:
      return step === "totp"
        ? "کد تایید دو مرحله‌ای پذیرفته نشد."
        : "ورود انجام نشد. لطفاً اطلاعات را بررسی کنید.";
  }
}

function challengeContinuityHeaders(challengeId: string | null): HeadersInit {
  if (!challengeId) return {};
  return { "X-Hamsu-Login-Challenge": challengeId };
}

export default function AdminLoginPage() {
  const router = useRouter();
  const [step, setStep] = useState<LoginStep>("credentials");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [totp, setTotp] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [messageTone, setMessageTone] = useState<"error" | "info">("error");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  /** Password-step ticket kept in memory when the HttpOnly cookie is dropped. */
  const challengeIdRef = useRef<string | null>(null);
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const pathname = router.pathname;

  function rememberChallengeId(raw: unknown): string | null {
    const parsed = parseLoginChallengeId(raw) ?? null;
    challengeIdRef.current = parsed;
    setChallengeId(parsed);
    return parsed;
  }

  function clearChallengeMemory() {
    challengeIdRef.current = null;
    setChallengeId(null);
  }

  function showCredentials(error?: string) {
    setStep("credentials");
    setTotp("");
    setPassword("");
    clearChallengeMemory();
    setMessageTone("error");
    setMessage(error || null);
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/auth/challenge", {
          ...AUTH_FETCH,
          headers: challengeContinuityHeaders(challengeIdRef.current),
        });
        const body = await res.json().catch(() => ({}));
        if (cancelled || busyRef.current) return;
        if (body.active) {
          rememberChallengeId(body.challenge_id);
          setStep("totp");
          if (body.username) setUsername(String(body.username));
          if (pathname !== "/login/totp") {
            void router.replace("/login/totp", undefined, { shallow: true });
          }
          return;
        }
        if (pathname === "/login/totp" && !challengeIdRef.current) {
          showCredentials(
            "مهلت یا اعتبار تأیید دو مرحله‌ای به پایان رسیده است. دوباره وارد شوید.",
          );
          void router.replace("/login");
        }
      } catch {
        if (!cancelled) {
          setMessageTone("error");
          setMessage("سامانه احراز هویت ادمین در حال حاضر در دسترس نیست.");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pathname, router]);

  async function resumeCredentialsStep() {
    try {
      await fetch("/api/auth/challenge", {
        ...AUTH_FETCH,
        method: "DELETE",
        headers: challengeContinuityHeaders(challengeIdRef.current),
      });
    } catch {
      /* still return to credentials */
    }
    showCredentials();
  }

  async function confirmChallengeActive(ticket: string | null): Promise<boolean> {
    const res = await fetch("/api/auth/challenge", {
      ...AUTH_FETCH,
      headers: challengeContinuityHeaders(ticket),
    });
    const body = await res.json().catch(() => ({}));
    if (body.active) {
      rememberChallengeId(body.challenge_id || ticket);
      if (body.username) setUsername(String(body.username));
      return true;
    }
    return false;
  }

  async function confirmSessionActive(): Promise<boolean> {
    const res = await fetch("/api/auth/me", AUTH_FETCH);
    if (!res.ok) return false;
    const body = await res.json().catch(() => ({}));
    return Boolean(body && (body.username || body.state));
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busyRef.current) return;

    if (step === "totp") {
      const normalized = normalizeOtpInput(totp);
      if (normalized !== totp) setTotp(normalized);
      if (!isCompleteTotpCode(normalized)) {
        setMessageTone("error");
        setMessage("کد تایید دو مرحله‌ای باید دقیقاً شش رقم باشد.");
        return;
      }
    } else {
      if (!username.trim() || !password) {
        setMessageTone("error");
        setMessage("نام کاربری و رمز عبور الزامی است.");
        return;
      }
    }

    busyRef.current = true;
    setBusy(true);
    setMessage(null);
    setMessageTone("info");
    setMessage(
      step === "totp" ? "در حال تأیید کد…" : "در حال بررسی اطلاعات ورود…",
    );

    try {
      const ticket = challengeIdRef.current || challengeId;
      const payload =
        step === "credentials"
          ? { username, password }
          : {
              totp: normalizeOtpInput(totp),
              ...(ticket ? { challenge_id: ticket } : {}),
            };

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
        setMessageTone("error");
        setMessage(loginErrorMessage(body, step));
        if (step === "totp") setTotp("");
        return;
      }

      if (body.require_totp) {
        // Already on TOTP: empty/missing code must not silently re-render the same step.
        if (step === "totp") {
          setMessageTone("error");
          setMessage("کد تایید دو مرحله‌ای الزامی است.");
          setTotp("");
          return;
        }
        setPassword("");
        setTotp("");
        const issued = rememberChallengeId(body.challenge_id);
        // Cookie may be missing; body/header continuity is enough to stay on TOTP.
        const active = issued
          ? await confirmChallengeActive(issued)
          : await confirmChallengeActive(null);
        if (!active && !issued) {
          showCredentials(
            "نشست تأیید دو مرحله‌ای برقرار نشد. دوباره وارد شوید و در صورت تکرار از مرورگر دیگری استفاده کنید.",
          );
          void router.replace("/login");
          return;
        }
        setMessage(null);
        setStep("totp");
        if (body.username) setUsername(String(body.username));
        void router.replace("/login/totp", undefined, { shallow: true });
        return;
      }

      clearChallengeMemory();

      // Setup journey: navigate from login JSON state. Do not require a second
      // /api/auth/me round-trip before leaving /login (middleware must allow /setup/*).
      if (
        body.setup_required ||
        body.state === "setup_password" ||
        body.state === "setup_totp"
      ) {
        setMessage(null);
        if (body.state === "setup_totp" || body.step === "totp") {
          await router.replace("/setup/totp");
          return;
        }
        await router.replace("/setup/password");
        return;
      }

      const sessionOk = await confirmSessionActive();
      if (!sessionOk) {
        setMessageTone("error");
        setMessage(
          "ورود تأیید شد اما نشست برقرار نشد. لطفاً دوباره تلاش کنید یا از مرورگر دیگری استفاده کنید.",
        );
        return;
      }

      setMessage(null);
      await router.replace("/");
    } catch {
      setMessageTone("error");
      setMessage("سامانه احراز هویت ادمین در حال حاضر در دسترس نیست.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const onTotpRoute = pathname === "/login/totp" || step === "totp";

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
      <form
        onSubmit={(e) => void onSubmit(e)}
        noValidate
        style={{ display: "grid", gap: "var(--space-4)" }}
      >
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
              disabled={busy}
            />
            <TextInput
              label="رمز عبور"
              name="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
              ltr
              disabled={busy}
            />
            <Button type="submit" variant="primary" block disabled={busy}>
              {busy ? "در حال بررسی…" : "ادامه"}
            </Button>
          </>
        ) : (
          <>
            {username ? (
              <p
                className="ltr-isolate"
                style={{
                  margin: 0,
                  color: "var(--text-secondary)",
                  font: "var(--font-support)",
                }}
                dir="ltr"
              >
                {username}
              </p>
            ) : null}
            <TextInput
              label="کد تایید دو مرحله‌ای"
              name="totp"
              value={totp}
              onChange={(e) => setTotp(normalizeOtpInput(e.target.value))}
              inputMode="numeric"
              required
              autoComplete="one-time-code"
              autoFocus
              ltr
              disabled={busy}
              hint="ارقام فارسی یا عربی نیز پذیرفته می‌شوند و به صورت خودکار یکسان‌سازی می‌شوند."
            />
            <Button
              type="submit"
              variant="primary"
              block
              disabled={busy || !isCompleteTotpCode(totp)}
            >
              {busy ? "در حال تأیید…" : "تأیید و ورود"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              block
              disabled={busy}
              onClick={() =>
                void resumeCredentialsStep().then(() => router.replace("/login"))
              }
            >
              بازگشت به مرحله قبل
            </Button>
          </>
        )}
        {message ? <StatusBanner tone={messageTone}>{message}</StatusBanner> : null}
        {!message && step === "credentials" && router.query.session === "refused" ? (
          <StatusBanner tone="warning">
            سامانهٔ هویت نشست شما را دیگر نپذیرفت. درخواست آخر انجام نشد و متن واردشده پاک شد. برای ادامه دوباره وارد شوید.
          </StatusBanner>
        ) : null}
        {!message && step === "credentials" && router.query.identity_session === "unconfirmed" ? (
          <StatusBanner tone="warning">
            از پنل خارج شدید، ولی سامانهٔ هویت پایان نشست خود را تأیید نکرد. آن نشست ممکن است تا پایان مهلت خود باز بماند.
          </StatusBanner>
        ) : null}
      </form>
    </AuthLayout>
  );
}
