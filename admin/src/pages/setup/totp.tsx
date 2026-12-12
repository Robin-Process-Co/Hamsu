import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/router";
import { AuthLayout } from "../../components/AuthLayout";
import { Button } from "../../components/ui/Button";
import { TextInput } from "../../components/ui/Field";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { Panel, panelStyles } from "../../components/ui/Panel";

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
      await router.replace("/login");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout
      documentTitle="ثبت TOTP · همسو ادمین"
      title="ثبت احراز هویت یک‌بارمصرف"
      support="نمایش اطلاعات ثبت به‌تنهایی ثبت را کامل نمی‌کند. باید یک کد معتبر تولیدشده از همین رمز را تأیید کنید."
      setupStep="totp"
      wide
    >
      {secret ? (
        <Panel title="اطلاعات ثبت در برنامهٔ احراز هویت">
          <p className={panelStyles.muted}>کلید محرمانه (Base32) — مقدار ذخیره‌شده تغییر نمی‌کند:</p>
          <code className={[panelStyles.pre, "ltr-isolate"].join(" ")} dir="ltr">
            {secret}
          </code>
          {otpauthUrl ? (
            <p className={[panelStyles.muted, "ltr-isolate"].join(" ")} dir="ltr">
              {otpauthUrl}
            </p>
          ) : null}
          <StatusBanner tone="info">
            نمایش این اطلاعات به‌معنای تکمیل ثبت نیست؛ فقط تأیید موفق کد توسط سرور دسترسی را باز می‌کند.
          </StatusBanner>
        </Panel>
      ) : (
        <p className={panelStyles.muted}>در حال آماده‌سازی…</p>
      )}

      <form onSubmit={onSubmit} style={{ display: "grid", gap: "var(--space-4)" }}>
        <TextInput
          label="کد شش‌رقمی"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
          inputMode="numeric"
          pattern="\d{6}"
          required
          ltr
          autoComplete="one-time-code"
        />
        <Button type="submit" variant="primary" block disabled={busy || !secret}>
          {busy ? "در حال تأیید…" : "تأیید و تکمیل راه‌اندازی"}
        </Button>
        {message ? <StatusBanner tone="error">{message}</StatusBanner> : null}
      </form>
    </AuthLayout>
  );
}
