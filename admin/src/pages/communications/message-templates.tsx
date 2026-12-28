import Head from "next/head";
import { useRouter } from "next/router";
import { useCallback, useEffect, useState } from "react";
import { AdminShell } from "../../components/AdminShell";
import { Templates, type Template, type TemplateVersion } from "../../components/communications/settings";
import { CommandRefused } from "../../components/communications/sms-providers";
import { StatusBanner } from "../../components/ui/StatusBanner";
import styles from "../../components/communications/comms.module.css";

/** A refusal proves that nothing changed (`CommandRefused`). Anything else leaves the outcome unknown. */
async function service<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/communications/service/${path}`, body === undefined ? undefined : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const answer = await res.json().catch(() => ({}));
  if (res.ok) return answer as T;
  if (res.status !== 504 && typeof answer.code === "string") throw new CommandRefused(answer.code);
  throw new Error("outcome unknown");
}

const textPath = (t: Pick<Template, "templateKey" | "channel">) => `templates/${t.templateKey}/${t.channel}`;

export default function MessageTemplatesPage() {
  const router = useRouter();
  const [permissions, setPermissions] = useState<string[] | null>(null);
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [publicationOpen, setPublicationOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const can = (key: string) => !!permissions?.includes(key);

  const load = useCallback(async () => {
    const [rows, publication] = await Promise.all([
      service<Template[]>("templates"),
      service<{ open: boolean }>("templates/publication"),
    ]);
    setTemplates(rows);
    setPublicationOpen(publication.open);
    setFailed(false);
  }, []);
  // A failed re-read is reported apart from the command before it.
  const refresh = useCallback(() => load().catch(() => setFailed(true)), [load]);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/auth/me");
      if (!res.ok) return void router.replace("/login");
      const me = await res.json();
      if (me.state !== "active") {
        return void router.replace(me.state === "setup_password" ? "/setup/password" : "/setup/totp");
      }
      const granted = Array.isArray(me.permissions) ? (me.permissions as string[]) : [];
      setPermissions(granted);
      if (granted.includes("communications:view")) await refresh();
    })();
  }, [router, refresh]);

  const draftVersion = (templateKey: string, channel: Template["channel"], locale: Template["locale"]) =>
    templates?.find((t) => t.templateKey === templateKey && t.channel === channel && t.locale === locale && t.status === "draft")?.version ?? 0;

  return (
    <AdminShell title="متن پیام‌ها" support="متن پیامک، ایمیل و اعلان">
      <Head><title>متن پیام‌ها</title></Head>
      {permissions === null ? <p role="status">در حال بارگذاری…</p> : (
        <div className={styles.stack}>
          {failed ? <StatusBanner tone="error">سرویس ارتباطات پاسخ نداد. متن‌ها خوانده نشد.</StatusBanner> : null}
          {/* A failed read is never shown as an empty list. */}
          {can("communications:view") && templates === null ? (failed ? null : <p role="status">در حال بارگذاری…</p>) : (
            <Templates can={can} templates={templates ?? []} publicationOpen={publicationOpen} onReload={refresh}
              onSaveDraft={async (templateKey, channel, locale, body) => {
                await service(`${textPath({ templateKey, channel })}/draft`, {
                  locale, body, expectedVersion: draftVersion(templateKey, channel, locale),
                  subject: templates?.find((t) => t.templateKey === templateKey && t.channel === channel && t.locale === locale)?.subject ?? undefined,
                });
                await refresh();
              }}
              onPublish={async (t) => {
                await service(`${textPath(t)}/publish`, { locale: t.locale, version: t.version });
                await refresh();
              }}
              onHistory={(t) => service<TemplateVersion[]>(`${textPath(t)}/history?locale=${t.locale}`)}
              onRestore={async (t, version) => {
                await service(`${textPath(t)}/restore`, {
                  locale: t.locale, version, expectedVersion: draftVersion(t.templateKey, t.channel, t.locale),
                });
                await refresh();
              }} />
          )}
        </div>
      )}
    </AdminShell>
  );
}
