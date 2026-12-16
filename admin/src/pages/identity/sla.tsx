import Head from "next/head";
import { FormEvent, useEffect, useState } from "react";
import { AdminShell } from "../../components/AdminShell";
import { Button } from "../../components/ui/Button";
import { TextInput } from "../../components/ui/Field";
import { Panel, panelStyles } from "../../components/ui/Panel";
import { StatusBanner } from "../../components/ui/StatusBanner";
import { useAdminSession } from "../../lib/use-admin-session";

/**
 * SLA visibility only — no invented timers, pause rules, or escalation recipients.
 */
export default function VerificationSlaPage() {
  const session = useAdminSession();
  const [durationHours, setDurationHours] = useState("");
  const [clockStartEvent, setClockStartEvent] = useState("");
  const [note, setNote] = useState("");
  const [version, setVersion] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [tone, setTone] = useState<"error" | "success" | "info">("info");

  useEffect(() => {
    if (session.loading) return;
    void (async () => {
      const res = await fetch("/api/identity/sla");
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setTone("error");
        setMessage(body.message || `بارگذاری ناموفق (${res.status})`);
        return;
      }
      setDurationHours(
        body.durationHours == null ? "" : String(body.durationHours),
      );
      setClockStartEvent(
        typeof body.clockStartEvent === "string" ? body.clockStartEvent : "",
      );
      setNote(typeof body.note === "string" ? body.note : "");
      setVersion(Number(body.version) || 0);
    })();
  }, [session.loading]);

  async function save(event: FormEvent, publish: boolean) {
    event.preventDefault();
    if (!session.isSuperAdmin) {
      setTone("error");
      setMessage("تغییر SLA فقط برای Super Admin مجاز است.");
      return;
    }
    setMessage(null);
    const res = await fetch("/api/identity/sla", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        durationHours: durationHours.trim() === "" ? null : Number(durationHours),
        clockStartEvent: clockStartEvent.trim() || null,
        publish,
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setTone("error");
      setMessage(body.message || `ذخیره ناموفق (${res.status})`);
      return;
    }
    setDurationHours(body.durationHours == null ? "" : String(body.durationHours));
    setClockStartEvent(typeof body.clockStartEvent === "string" ? body.clockStartEvent : "");
    setNote(typeof body.note === "string" ? body.note : "");
    setVersion(Number(body.version) || 0);
    setTone("success");
    setMessage(publish ? "تنظیمات SLA منتشر شد." : "پیش‌نویس SLA ذخیره شد.");
  }

  return (
    <>
      <Head>
        <title>SLA احراز · همسو ادمین</title>
      </Head>
      <AdminShell
        title="پایش SLA احراز"
        support="مدت پیش‌فرض، قوانین توقف ساعت، و گیرندگان تشدید OPEN هستند و اختراع نمی‌شوند."
        username={session.username}
      >
        {message ? <StatusBanner tone={tone}>{message}</StatusBanner> : null}
        <Panel title={`پیکربندی SLA (نسخه ${version})`}>
          <p className={panelStyles.muted}>{note || "هنوز بارگذاری نشده."}</p>
          <p className={panelStyles.muted}>
            escalationConfigured: false — گیرنده تشدید تعریف نشده است.
          </p>
          <form style={{ display: "grid", gap: "var(--space-4)", maxWidth: 480, marginTop: "var(--space-4)" }}>
            <TextInput
              label="مدت (ساعت) — خالی = پیکربندی‌نشده"
              value={durationHours}
              onChange={(e) => setDurationHours(e.target.value)}
              ltr
            />
            <TextInput
              label="رویداد شروع ساعت (اختیاری؛ OPEN)"
              value={clockStartEvent}
              onChange={(e) => setClockStartEvent(e.target.value)}
              ltr
            />
            {session.isSuperAdmin ? (
              <div className={panelStyles.actions}>
                <Button type="button" variant="secondary" onClick={(e) => void save(e as unknown as FormEvent, false)}>
                  ذخیره پیش‌نویس
                </Button>
                <Button type="button" variant="primary" onClick={(e) => void save(e as unknown as FormEvent, true)}>
                  انتشار
                </Button>
              </div>
            ) : (
              <p className={panelStyles.muted}>مشاهده برای اپراتور مجاز؛ ویرایش فقط Super Admin.</p>
            )}
          </form>
        </Panel>
        <Panel title="موارد معوق">
          <p className={panelStyles.muted}>
            تا وقتی مدت SLA منتشر نشده باشد، فهرست معوق نمایش داده نمی‌شود (عدم اختراع تایمر).
          </p>
        </Panel>
      </AdminShell>
    </>
  );
}
