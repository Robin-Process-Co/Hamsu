import Head from "next/head";
import { FormEvent, useEffect, useRef, useState } from "react";
import { useRouter } from "next/router";
import { AdminShell } from "../../../components/AdminShell";
import { Button } from "../../../components/ui/Button";
import { TextInput } from "../../../components/ui/Field";
import { Panel, panelStyles } from "../../../components/ui/Panel";
import { StatusBanner } from "../../../components/ui/StatusBanner";

const SMTP_TEST_TIMEOUT_MS = 45_000;

type SmtpSettings = {
  host: string;
  port: number;
  user: string;
  from: string;
  passwordConfigured: boolean;
  secureStorageReady?: boolean;
  secureStorageMessage?: string;
};

/**
 * SMTP transport settings (D-128 / D-129). Password is write-only; never displayed.
 * Does not include registration OTP monitoring, resend, or manual verification.
 */
export default function SmtpSettingsPage() {
  const router = useRouter();
  const [username, setUsername] = useState<string | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [host, setHost] = useState("");
  const [port, setPort] = useState("587");
  const [user, setUser] = useState("");
  const [from, setFrom] = useState("");
  const [password, setPassword] = useState("");
  const [passwordConfigured, setPasswordConfigured] = useState(false);
  const [secureStorageReady, setSecureStorageReady] = useState(false);
  const [secureStorageMessage, setSecureStorageMessage] = useState<string | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testTo, setTestTo] = useState("");
  const [testing, setTesting] = useState(false);
  const [testFeedback, setTestFeedback] = useState<string | null>(null);
  const [testFeedbackTone, setTestFeedbackTone] = useState<"error" | "success" | "info">(
    "info",
  );
  const [testReferenceId, setTestReferenceId] = useState<string | null>(null);
  const testingLockRef = useRef(false);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/auth/me");
      if (!res.ok) {
        void router.replace("/login");
        return;
      }
      const me = await res.json();
      if (me.state !== "active") {
        void router.replace(me.state === "setup_password" ? "/setup/password" : "/setup/totp");
        return;
      }
      const perms = Array.isArray(me.permissions) ? (me.permissions as string[]) : [];
      setUsername(me.username);
      setPermissions(perms);
      if (!perms.includes("smtp:manage")) {
        setError("مجوز smtp:manage برای این حساب موجود نیست.");
        setLoading(false);
        return;
      }
      const smtpRes = await fetch("/api/communications/smtp");
      if (!smtpRes.ok) {
        setError("بارگذاری تنظیمات SMTP ممکن نشد.");
        setLoading(false);
        return;
      }
      const smtp = (await smtpRes.json()) as SmtpSettings;
      setHost(smtp.host || "");
      setPort(String(smtp.port || 587));
      setUser(smtp.user || "");
      setFrom(smtp.from || "");
      setPasswordConfigured(Boolean(smtp.passwordConfigured));
      setSecureStorageReady(Boolean(smtp.secureStorageReady));
      setSecureStorageMessage(
        typeof smtp.secureStorageMessage === "string"
          ? smtp.secureStorageMessage
          : null,
      );
      setLoading(false);
    })();
  }, [router]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    if (password.trim() && !secureStorageReady) {
      setError(secureStorageMessage || "Secure SMTP storage is not ready.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/communications/smtp", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          host,
          port: Number(port),
          user,
          from,
          ...(password.trim() && secureStorageReady
            ? { password: password.trim() }
            : {}),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(
          typeof body.message === "string"
            ? body.message
            : `ذخیره ناموفق بود (${res.status})`,
        );
        return;
      }
      const smtp = body as SmtpSettings;
      setHost(smtp.host || "");
      setPort(String(smtp.port || 587));
      setUser(smtp.user || "");
      setFrom(smtp.from || "");
      setPasswordConfigured(Boolean(smtp.passwordConfigured));
      setSecureStorageReady(Boolean(smtp.secureStorageReady));
      setSecureStorageMessage(
        typeof smtp.secureStorageMessage === "string"
          ? smtp.secureStorageMessage
          : null,
      );
      setPassword("");
      setSuccess("تنظیمات SMTP ذخیره شد. رمز عبور هرگز نمایش داده نمی‌شود.");
    } catch {
      setError("ذخیره تنظیمات SMTP ممکن نشد.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Head>
        <title>تنظیمات SMTP · همسو ادمین</title>
      </Head>
      <AdminShell
        title="تنظیمات SMTP"
        support="حمل‌ونقل ایمیل خروجی. رمز عبور فقط نوشتنی است و هرگز بازخوانی نمی‌شود. پایش ارسال و OTP ثبت‌نام در این صفحه نیست."
        username={username}
        permissions={permissions}
      >
        {loading ? (
          <p>در حال بارگذاری…</p>
        ) : (
          <Panel title="اتصال SMTP">
            {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
            {success ? <StatusBanner tone="success">{success}</StatusBanner> : null}
            {!secureStorageReady ? (
              <StatusBanner tone="error">
                {secureStorageMessage || "Secure SMTP storage is not ready."}
              </StatusBanner>
            ) : null}
            <p className={panelStyles.muted}>
              وضعیت رمز:{" "}
              {passwordConfigured ? "پیکربندی‌شده (مخفی)" : "پیکربندی نشده"}
            </p>
            <form onSubmit={(e) => void onSubmit(e)}>
              <TextInput
                label="میزبان (Host)"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                required
                ltr
                autoComplete="off"
              />
              <TextInput
                label="درگاه (Port)"
                value={port}
                onChange={(e) => setPort(e.target.value)}
                required
                ltr
                inputMode="numeric"
                autoComplete="off"
              />
              <TextInput
                label="نام کاربری"
                value={user}
                onChange={(e) => setUser(e.target.value)}
                ltr
                autoComplete="off"
              />
              <TextInput
                label="فرستنده (From)"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                ltr
                autoComplete="off"
              />
              <TextInput
                label="رمز عبور (فقط جایگزینی)"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                hint={
                  secureStorageReady
                    ? "خالی بگذارید تا رمز فعلی تغییر نکند. مقدار ذخیره‌شده هرگز نمایش داده نمی‌شود."
                    : "Secure SMTP storage is not ready. Credential submission is disabled."
                }
                ltr
                autoComplete="new-password"
                disabled={!secureStorageReady}
              />
              <Button
                type="submit"
                variant="primary"
                disabled={saving || !permissions.includes("smtp:manage")}
              >
                {saving ? "در حال ذخیره…" : "ذخیره"}
              </Button>
            </form>
          </Panel>
        )}
        {!loading && permissions.includes("smtp:manage") ? (
          <Panel title="ایمیل آزمایشی کنترل‌شده">
            <p className={panelStyles.muted}>
              پذیرش توسط سرور SMTP به‌معنای تأیید صندوق ورودی یا صحت‌سنجی ایمیل نیست.
              گیرنده را صریحاً وارد کنید. رمز عبور ذخیره‌شده هرگز نمایش داده نمی‌شود.
            </p>
            {testFeedback ? (
              <StatusBanner tone={testFeedbackTone}>
                {testFeedback}
                {testReferenceId ? (
                  <>
                    {" "}
                    <span className="ltr-isolate" dir="ltr">
                      (مرجع: {testReferenceId})
                    </span>
                  </>
                ) : null}
              </StatusBanner>
            ) : null}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (testingLockRef.current) return;
                void (async () => {
                  testingLockRef.current = true;
                  setTestFeedback(null);
                  setTestReferenceId(null);
                  setTestFeedbackTone("info");
                  setTesting(true);
                  setTestFeedback("در حال ارسال…");
                  const controller = new AbortController();
                  const timer = window.setTimeout(
                    () => controller.abort(),
                    SMTP_TEST_TIMEOUT_MS,
                  );
                  try {
                    const res = await fetch("/api/communications/smtp/test", {
                      method: "POST",
                      credentials: "same-origin",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ to: testTo.trim() }),
                      signal: controller.signal,
                    });
                    const body = await res.json().catch(() => ({}));
                    const ref =
                      typeof body.reference_id === "string" ? body.reference_id : null;
                    setTestReferenceId(ref);
                    if (!res.ok) {
                      setTestFeedbackTone("error");
                      setTestFeedback(
                        typeof body.message === "string"
                          ? body.message
                          : `ارسال آزمایشی ناموفق بود (${res.status}).`,
                      );
                      return;
                    }
                    if (body.queued === true) {
                      setTestFeedbackTone("info");
                      setTestFeedback(
                        typeof body.message === "string"
                          ? body.message
                          : "پیام آزمایشی در صف قرار گرفت (هنوز ارسال نشده).",
                      );
                      return;
                    }
                    setTestFeedbackTone("success");
                    setTestFeedback(
                      typeof body.message === "string"
                        ? body.message
                        : "حمل‌ونقل SMTP پیام آزمایشی را پذیرفت. این به‌معنای تحویل به صندوق ورودی نیست.",
                    );
                  } catch (err) {
                    setTestFeedbackTone("error");
                    if (err instanceof DOMException && err.name === "AbortError") {
                      setTestFeedback(
                        "مهلت پاسخ ارسال آزمایشی به پایان رسید. می‌توانید دوباره تلاش کنید.",
                      );
                    } else {
                      setTestFeedback(
                        "ارسال ایمیل آزمایشی ممکن نشد. اتصال شبکه یا سامانه را بررسی کنید.",
                      );
                    }
                  } finally {
                    window.clearTimeout(timer);
                    setTesting(false);
                    testingLockRef.current = false;
                  }
                })();
              }}
            >
              <TextInput
                label="گیرنده آزمایشی"
                value={testTo}
                onChange={(e) => setTestTo(e.target.value)}
                required
                ltr
                autoComplete="off"
                hint="آدرس کنترل‌شده خودتان را وارد کنید. این مقدار در چت یا تیکت قرار نگیرد اگر حساس است."
              />
              <Button
                type="submit"
                variant="secondary"
                disabled={
                  testing ||
                  !secureStorageReady ||
                  !permissions.includes("smtp:manage") ||
                  !testTo.trim()
                }
              >
                {testing ? "در حال ارسال…" : "ارسال ایمیل آزمایشی"}
              </Button>
            </form>
          </Panel>
        ) : null}
      </AdminShell>
    </>
  );
}
