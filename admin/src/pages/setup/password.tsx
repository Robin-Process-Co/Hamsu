import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/router";
import { AuthLayout } from "../../components/AuthLayout";
import { Button } from "../../components/ui/Button";
import { TextInput } from "../../components/ui/Field";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { PASSWORD_OUTCOME_UNKNOWN, panelWriteError } from "../../lib/panel-write";

export default function SetupPasswordPage() {
  const router = useRouter();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/auth/me", { credentials: "same-origin" });
        if (!res.ok) {
          void router.replace("/login");
          return;
        }
        const me = await res.json();
        if (me.state === "setup_totp") void router.replace("/setup/totp");
        if (me.state === "active") void router.replace("/");
      } catch {
        setMessage("سامانه احراز هویت ادمین در حال حاضر در دسترس نیست.");
      }
    })();
  }, [router]);

  /** After an answer that proves nothing: goes on if the server already finished this step. */
  async function stepFinished(): Promise<boolean> {
    const me = await fetch("/api/auth/me", { credentials: "same-origin" }).then((res) => res.json()).catch(() => null);
    const next = me?.state === "setup_totp" ? "/setup/totp" : me?.state === "active" ? "/" : null;
    if (next) void router.replace(next);
    return next !== null;
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setMessage(null);
    if (newPassword !== confirm) {
      setMessage("رمز عبور جدید و تکرار آن یکسان نیستند.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/auth/setup/password", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        if ((res.status >= 500 || body.code === "OUTCOME_UNKNOWN") && (await stepFinished())) return;
        setMessage(panelWriteError(res.status, body.message, `درخواست پذیرفته نشد (${res.status}).`, PASSWORD_OUTCOME_UNKNOWN));
        return;
      }
      await router.replace("/setup/totp");
    } catch {
      if (!(await stepFinished())) setMessage(PASSWORD_OUTCOME_UNKNOWN);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout
      documentTitle="راه‌اندازی اولیه · همسو ادمین"
      title="راه‌اندازی اولیه و ارتقای امنیت حساب مدیر سیستم"
      support="برای ادامه، ابتدا رمز عبور موقت را تغییر دهید. پس از موفقیت، رمز عبور قبلی دیگر معتبر نخواهد بود."
      setupStep="password"
    >
      <form onSubmit={onSubmit} style={{ display: "grid", gap: "var(--space-4)" }}>
        <TextInput
          label="رمز عبور فعلی"
          type="password"
          ltr
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
          required
          autoComplete="current-password"
        />
        <TextInput
          label="رمز عبور جدید"
          type="password"
          ltr
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          required
          minLength={14}
          autoComplete="new-password"
        />
        <TextInput
          label="تکرار رمز عبور جدید"
          type="password"
          ltr
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          required
          minLength={14}
          autoComplete="new-password"
        />
        <Button type="submit" variant="primary" block disabled={busy}>
          {busy ? "در حال ذخیره…" : "ادامه"}
        </Button>
        {message ? <StatusBanner tone="error">{message}</StatusBanner> : null}
      </form>
    </AuthLayout>
  );
}
