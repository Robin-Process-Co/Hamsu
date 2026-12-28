import Head from "next/head";
import { FormEvent, useEffect, useRef, useState } from "react";
import { useRouter } from "next/router";
import { AdminShell } from "../../../components/AdminShell";
import { Button } from "../../../components/ui/Button";
import { FieldGrid, SecretInput, TextInput } from "../../../components/ui/Field";
import { RecordSection, Settings } from "../../../components/ui/Record";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { PANEL_OUTCOME_UNKNOWN, panelWriteError } from "../../../lib/panel-write";
import styles from "./smtp.module.css";

const TEST_OUTCOME_UNKNOWN = "پاسخ قطعی نرسید و ممکن است پیام آزمایشی ارسال شده باشد. پیش از تکرار، صندوق گیرنده را بررسی کنید.";
const SMTP_TEST_TIMEOUT_MS = 45_000;
const STORAGE_NOT_READY = "محل امن نگهداری گذرواژه آماده نیست. تا آماده‌شدن آن، گذرواژهٔ تازه ذخیره نمی‌شود و ایمیل آزمایشی فرستاده نمی‌شود.";

type SmtpSettings = {
  host: string;
  port: number;
  user: string;
  from: string;
  passwordConfigured: boolean;
  secureStorageReady?: boolean;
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
        setError("حساب شما مجوز «مدیریت تنظیمات ایمیل» را ندارد.");
        setLoading(false);
        return;
      }
      const smtpRes = await fetch("/api/communications/smtp");
      if (!smtpRes.ok) {
        setError("خواندن تنظیمات ایمیل ممکن نشد.");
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
      setLoading(false);
    })();
  }, [router]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSuccess(null);
    if (password.trim() && !secureStorageReady) {
      setError(STORAGE_NOT_READY);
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
        setError(panelWriteError(res.status, body.message, `ذخیره پذیرفته نشد (${res.status}).`));
        return;
      }
      const smtp = body as SmtpSettings;
      setHost(smtp.host || "");
      setPort(String(smtp.port || 587));
      setUser(smtp.user || "");
      setFrom(smtp.from || "");
      setPasswordConfigured(Boolean(smtp.passwordConfigured));
      setSecureStorageReady(Boolean(smtp.secureStorageReady));
      setPassword("");
      setSuccess("تنظیمات ایمیل ذخیره شد.");
    } catch {
      setError(PANEL_OUTCOME_UNKNOWN);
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
        support="سروری که ایمیل‌های همسو از آن فرستاده می‌شود."
      >
        {loading ? (
          <p role="status">در حال بارگذاری…</p>
        ) : (
          <Settings>
          <RecordSection title="اتصال سرور ایمیل">
            {error ? <StatusBanner tone="error">{error}</StatusBanner> : null}
            {success ? <StatusBanner tone="success">{success}</StatusBanner> : null}
            {!secureStorageReady ? (
              <StatusBanner tone="error">{STORAGE_NOT_READY}</StatusBanner>
            ) : null}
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
                    passwordConfigured
                      ? "گذرواژه ذخیره شده است. برای حفظ آن خالی بگذارید."
                      : "هنوز گذرواژه‌ای ذخیره نشده است."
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
          </RecordSection>
        {permissions.includes("smtp:manage") ? (
          <RecordSection title="ارسال ایمیل آزمایشی" note="پذیرفته شدن پیام توسط سرور ایمیل به‌معنای رسیدن آن به صندوق ورودی نیست.">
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
                        panelWriteError(res.status, body.message, `ارسال آزمایشی پذیرفته نشد (${res.status}).`, TEST_OUTCOME_UNKNOWN),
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
                  } catch {
                    setTestFeedbackTone("error");
                    setTestFeedback(TEST_OUTCOME_UNKNOWN);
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
          </RecordSection>
        ) : null}
          </Settings>
        )}
      </AdminShell>
    </>
  );
}
