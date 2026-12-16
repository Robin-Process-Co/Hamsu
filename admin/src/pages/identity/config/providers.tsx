import Head from "next/head";
import { FormEvent, useEffect, useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { Button } from "../../../components/ui/Button";
import { Panel, panelStyles } from "../../../components/ui/Panel";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { useAdminSession } from "../../../lib/use-admin-session";

export default function ProvidersConfigPage() {
  const session = useAdminSession();
  const [catalog, setCatalog] = useState<string[]>([]);
  const [enabled, setEnabled] = useState<string[]>([]);
  const [version, setVersion] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [tone, setTone] = useState<"error" | "success" | "info">("info");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (session.loading) return;
    if (!session.isSuperAdmin) {
      setTone("error");
      setMessage("فقط Super Admin می‌تواند پیکربندی ارائه‌دهنده را مدیریت کند.");
      setLoading(false);
      return;
    }
    void (async () => {
      const res = await fetch("/api/identity/providers");
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setTone("error");
        setMessage(body.message || `بارگذاری ناموفق (${res.status})`);
        setLoading(false);
        return;
      }
      setCatalog((body.capabilityCatalog as string[]) || []);
      setEnabled((body.enabledCapabilities as string[]) || []);
      setVersion(Number(body.version) || 0);
      setLoading(false);
    })();
  }, [session.loading, session.isSuperAdmin]);

  function toggle(cap: string) {
    setEnabled((prev) =>
      prev.includes(cap) ? prev.filter((c) => c !== cap) : [...prev, cap],
    );
  }

  async function save(event: FormEvent, publish: boolean) {
    event.preventDefault();
    setMessage(null);
    const res = await fetch("/api/identity/providers", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabledCapabilities: enabled, publish }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setTone("error");
      setMessage(body.message || `ذخیره ناموفق (${res.status})`);
      return;
    }
    setEnabled((body.enabledCapabilities as string[]) || []);
    setVersion(Number(body.version) || 0);
    setTone("success");
    setMessage(publish ? "نسخه منتشر شد." : "پیش‌نویس ذخیره شد.");
  }

  return (
    <>
      <Head>
        <title>ارائه‌دهنده احراز · همسو ادمین</title>
      </Head>
      <AdminShell
        title="پیکربندی ارائه‌دهنده احراز"
        support="Finnotech انتخاب شده است؛ همه عملیات کاتالوگ به‌صورت پیش‌فرض فعال نیستند. سوئیچ دور زدن KYC وجود ندارد."
        username={session.username}
      >
        {message ? <StatusBanner tone={tone}>{message}</StatusBanner> : null}
        <Panel title={`توانایی‌های فعال (نسخه ${version})`}>
          {loading ? (
            <p className={panelStyles.muted}>در حال بارگذاری…</p>
          ) : (
            <form style={{ display: "grid", gap: "var(--space-3)" }}>
              <p className={panelStyles.muted}>
                ارائه‌دهنده: Finnotech — فقط موارد علامت‌خورده فعال‌اند.
              </p>
              {catalog.map((cap) => (
                <label key={cap} style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <input
                    type="checkbox"
                    checked={enabled.includes(cap)}
                    onChange={() => toggle(cap)}
                  />
                  <span className="ltr-isolate" dir="ltr">
                    {cap}
                  </span>
                </label>
              ))}
              <p className={panelStyles.muted}>
                kycBypassAvailable: false — دور زدن عمومی احراز مجاز نیست.
              </p>
              <div className={panelStyles.actions}>
                <Button type="button" variant="secondary" onClick={(e) => void save(e as unknown as FormEvent, false)}>
                  ذخیره پیش‌نویس
                </Button>
                <Button type="button" variant="primary" onClick={(e) => void save(e as unknown as FormEvent, true)}>
                  انتشار نسخه
                </Button>
              </div>
            </form>
          )}
        </Panel>
      </AdminShell>
    </>
  );
}
