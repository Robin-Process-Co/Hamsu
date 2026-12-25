import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/router";
import { QRCodeSVG } from "qrcode.react";
import { AuthLayout } from "../../components/AuthLayout";
import { Button } from "../../components/ui/Button";
import { TextInput } from "../../components/ui/Field";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { panelWriteError } from "../../lib/panel-write";
import { Panel, panelStyles } from "../../components/ui/Panel";
import { normalizeOtpInput } from "../../lib/otp-digits";

const TOTP_OUTCOME_UNKNOWN = "نتیجه تأیید نشد و ممکن است کد ثبت شده باشد. در همین صفحه کد تازهٔ برنامه را دوباره وارد کنید.";

export default function SetupTotpPage() {
  const router = useRouter();
  const [secret, setSecret] = useState<string | null>(null);
  const [otpauthUrl, setOtpauthUrl] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const meRes = await fetch("/api/auth/me", { credentials: "same-origin" });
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
        const start = await fetch("/api/auth/setup/totp/start", {
          method: "POST",
          credentials: "same-origin",
        });
        const body = await start.json().catch(() => ({}));
        if (!start.ok) {
          setMessage(body.message || "شروع ثبت کد یک‌بارمصرف ناموفق بود.");
          return;
        }
        setSecret(body.secret);
        setOtpauthUrl(body.otpauthUrl);
      } catch {
        setMessage("سامانه احراز هویت ادمین در حال حاضر در دسترس نیست.");
      }
    })();
  }, [router]);

  async function copySecret() {
    if (!secret) return;
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setMessage("رونوشت کلید متنی در این مرورگر در دسترس نیست.");
    }
  }

  /** After an answer that proves nothing: goes on if the server already finished this step. */
  async function stepFinished(): Promise<boolean> {
    const me = await fetch("/api/auth/me", { credentials: "same-origin" }).then((res) => res.json()).catch(() => null);
    const next = me?.state === "active" ? "/" : null;
    if (next) void router.replace(next);
    return next !== null;
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/auth/setup/totp/verify", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status >= 500 && (await stepFinished())) return;
        setMessage(panelWriteError(res.status, body.message, "کد پذیرفته نشد.", TOTP_OUTCOME_UNKNOWN));
        return;
      }
      await router.replace("/");
    } catch {
      if (!(await stepFinished())) setMessage(TOTP_OUTCOME_UNKNOWN);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout
      documentTitle="راه‌اندازی امنیتی · همسو ادمین"
      title="راه‌اندازی اولیه و ارتقای امنیت حساب مدیر سیستم"
      support="کد QR زیر را با نرم‌افزار اعتبارسنجی خود (مانند Google Authenticator) اسکن کنید، سپس کد شش‌رقمی را وارد کنید."
      setupStep="totp"
      wide
    >
      {secret && otpauthUrl ? (
        <Panel title="ثبت در برنامهٔ اعتبارسنجی">
          <div
            style={{
              display: "flex",
              justifyContent: "center",
              padding: "var(--space-4)",
              background: "var(--surface-subtle)",
              borderRadius: "var(--radius-control)",
              border: "var(--border-width) solid var(--border-subtle)",
            }}
          >
            <QRCodeSVG
              value={otpauthUrl}
              size={200}
              level="M"
              marginSize={2}
              title="کد QR ثبت احراز هویت یک‌بارمصرف"
            />
          </div>
          <p className={panelStyles.muted}>کلید متنی پشتیبان:</p>
          <code className={[panelStyles.pre, "ltr-isolate"].join(" ")} dir="ltr">
            {secret}
          </code>
          <Button type="button" variant="secondary" onClick={() => void copySecret()}>
            {copied ? "کپی شد" : "کپی کلید متنی"}
          </Button>
          <StatusBanner tone="info">
            نمایش کد QR به‌معنای تکمیل ثبت نیست؛ فقط تأیید موفق کد شش‌رقمی توسط سرور دسترسی را باز می‌کند.
          </StatusBanner>
        </Panel>
      ) : (
        <p className={panelStyles.muted}>در حال آماده‌سازی…</p>
      )}

      <form onSubmit={onSubmit} style={{ display: "grid", gap: "var(--space-4)" }}>
        <TextInput
          label="کد تایید دو مرحله‌ای"
          value={code}
          onChange={(e) => setCode(normalizeOtpInput(e.target.value))}
          inputMode="numeric"
          pattern="\d{6}"
          required
          ltr
          autoComplete="one-time-code"
        />
        <Button type="submit" variant="primary" block disabled={busy || !secret || code.length !== 6}>
          {busy ? "در حال تأیید…" : "تأیید و تکمیل راه‌اندازی"}
        </Button>
        {message ? <StatusBanner tone="error">{message}</StatusBanner> : null}
      </form>
    </AuthLayout>
  );
}
