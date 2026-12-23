import Head from "next/head";
import { FormEvent, useEffect, useRef, useState } from "react";
import { useRouter } from "next/router";
import { AdminShell } from "../../../components/AdminShell";
import { Button } from "../../../components/ui/Button";
import { FieldGrid, SecretInput, TextInput } from "../../../components/ui/Field";
import { Panel, panelStyles } from "../../../components/ui/Panel";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import styles from "./smtp.module.css";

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
        <title>تنظیمات ایمیل · همسو ادمین</title>
      </Head>
      <AdminShell
        title="تنظیمات ایمیل"
        support="اتصال سرویس ارسال ایمیل. گذرواژه پس از ذخیره نمایش داده نمی‌شود."
      >
        {loading ? (
          <p>در حال بارگذاری…</p>
        ) : (
          <Panel title="اتصال سرور ایمیل">
            {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
            {success ? <StatusBanner tone="success">{success}</StatusBanner> : null}
            {!secureStorageReady ? (
              <StatusBanner tone="error">
                {secureStorageMessage || "Secure SMTP storage is not ready."}
              </StatusBanner>
            ) : null}
            <p className={panelStyles.muted}>
              گذرواژه:{" "}
              {passwordConfigured ? "ذخیره شده" : "ذخیره نشده"}
            </p>
            <form className={styles.form} onSubmit={(e) => void onSubmit(e)}>
              <FieldGrid>
                <TextInput
                  id="smtp-host"
                  label="میزبان"
                  requirement="required"
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  required
                  ltr
                  autoComplete="off"
                />
                <TextInput
                  id="smtp-port"
                  label="درگاه"
                  requirement="required"
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  required
                  ltr
                  inputMode="numeric"
                  autoComplete="off"
                />
                <TextInput
                  id="smtp-user"
                  label="نام کاربری"
                  requirement="optional"
                  value={user}
                  onChange={(e) => setUser(e.target.value)}
                  ltr
                  autoComplete="off"
                />
                <TextInput
                  id="smtp-from"
                  label="نشانی فرستنده"
                  requirement="optional"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                  ltr
                  autoComplete="off"
                />
                <SecretInput
                  id="smtp-password"
                  label="گذرواژه"
                  requirement="optional"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  hint={
                    secureStorageReady
                      ? "برای حفظ گذرواژهٔ فعلی خالی بگذارید. مقدار ذخیره‌شده نمایش داده نمی‌شود."
                      : "Secure SMTP storage is not ready. Credential submission is disabled."
                  }
                  autoComplete="new-password"
                  disabled={!secureStorageReady}
                />
              </FieldGrid>
              <div className={styles.actions}>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={saving || !permissions.includes("smtp:manage")}
                  aria-busy={saving}
                >
                  {saving ? "در حال ذخیره…" : "ذخیره تنظیمات"}
                </Button>
              </div>
            </form>
          </Panel>
        )}
        {!loading && permissions.includes("smtp:manage") ? (
          <Panel title="ارسال ایمیل آزمایشی">
            <p className={panelStyles.muted}>
              پذیرفته شدن پیام توسط سرور ایمیل به‌معنای رسیدن آن به صندوق ورودی نیست.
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
              className={styles.inlineForm}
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
                        : "سرور ایمیل پیام آزمایشی را پذیرفت. این به‌معنای رسیدن آن به صندوق ورودی نیست.",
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
                id="smtp-test-to"
                label="گیرنده"
                requirement="required"
                value={testTo}
                onChange={(e) => setTestTo(e.target.value)}
                required
                ltr
                autoComplete="off"
                hint="نشانی ایمیلی که در اختیار خودتان است."
              />
              <Button
                type="submit"
                variant="secondary"
                aria-busy={testing}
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
