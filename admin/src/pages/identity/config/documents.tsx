import Head from "next/head";
import { FormEvent, useEffect, useState } from "react";
import { AdminShell } from "../../../components/AdminShell";
import { Button } from "../../../components/ui/Button";
import { TextArea } from "../../../components/ui/Field";
import { Panel, panelStyles } from "../../../components/ui/Panel";
import { StatusBanner } from "../../../components/ui/StatusBanner";
import { useAdminSession } from "../../../lib/use-admin-session";

function linesToList(text: string): string[] {
  return text
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

function listToLines(list: string[]): string {
  return list.join("\n");
}

export default function DocumentsConfigPage() {
  const session = useAdminSession();
  const [naturalPerson, setNaturalPerson] = useState("");
  const [legalEntity, setLegalEntity] = useState("");
  const [foreign, setForeign] = useState("");
  const [version, setVersion] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [tone, setTone] = useState<"error" | "success" | "info">("info");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (session.loading) return;
    if (!session.isSuperAdmin) {
      setTone("error");
      setMessage("فقط Super Admin می‌تواند چک‌لیست مدارک را مدیریت کند.");
      setLoading(false);
      return;
    }
    void (async () => {
      const res = await fetch("/api/identity/checklists");
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setTone("error");
        setMessage(body.message || `بارگذاری ناموفق (${res.status})`);
        setLoading(false);
        return;
      }
      setNaturalPerson(listToLines((body.naturalPerson as string[]) || []));
      setLegalEntity(listToLines((body.legalEntity as string[]) || []));
      setForeign(listToLines((body.foreign as string[]) || []));
      setVersion(Number(body.version) || 0);
      setLoading(false);
    })();
  }, [session.loading, session.isSuperAdmin]);

  async function save(event: FormEvent, publish: boolean) {
    event.preventDefault();
    setMessage(null);
    const res = await fetch("/api/identity/checklists", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        naturalPerson: linesToList(naturalPerson),
        legalEntity: linesToList(legalEntity),
        foreign: linesToList(foreign),
        publish,
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setTone("error");
      setMessage(body.message || `ذخیره ناموفق (${res.status})`);
      return;
    }
    setNaturalPerson(listToLines((body.naturalPerson as string[]) || []));
    setLegalEntity(listToLines((body.legalEntity as string[]) || []));
    setForeign(listToLines((body.foreign as string[]) || []));
    setVersion(Number(body.version) || 0);
    setTone("success");
    setMessage(publish ? "چک‌لیست منتشر شد." : "پیش‌نویس ذخیره شد.");
  }

  return (
    <>
      <Head>
        <title>چک‌لیست مدارک · همسو ادمین</title>
      </Head>
      <AdminShell
        title="چک‌لیست مدارک"
        support="هر خط یک کد مدرک است. فهرست دقیق حوزه قضایی ممکن است OPEN باشد؛ تغییرات نسخه‌گذاری و ممیزی می‌شوند."
        username={session.username}
      >
        {message ? <StatusBanner tone={tone}>{message}</StatusBanner> : null}
        <Panel title={`نسخه ${version}`}>
          {loading ? (
            <p className={panelStyles.muted}>در حال بارگذاری…</p>
          ) : (
            <form style={{ display: "grid", gap: "var(--space-4)", maxWidth: 560 }}>
              <TextArea
                label="شخص حقیقی (هر خط یک کد)"
                value={naturalPerson}
                onChange={(e) => setNaturalPerson(e.target.value)}
                rows={4}
              />
              <TextArea
                label="شخص حقوقی"
                value={legalEntity}
                onChange={(e) => setLegalEntity(e.target.value)}
                rows={4}
              />
              <TextArea
                label="کاربر خارجی"
                value={foreign}
                onChange={(e) => setForeign(e.target.value)}
                rows={4}
              />
              <div className={panelStyles.actions}>
                <Button type="button" variant="secondary" onClick={(e) => void save(e as unknown as FormEvent, false)}>
                  ذخیره پیش‌نویس
                </Button>
                <Button type="button" variant="primary" onClick={(e) => void save(e as unknown as FormEvent, true)}>
                  انتشار
                </Button>
              </div>
            </form>
          )}
        </Panel>
      </AdminShell>
    </>
  );
}
