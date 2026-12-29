/**
 * The shell of a live communications page: the Admin session, the operator's keys and one read of
 * the page's data. A failed read is never shown as an empty list.
 */
import Head from "next/head";
import { useRouter } from "next/router";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { AdminShell } from "../AdminShell";
import { StatusBanner } from "../ui/StatusBanner";
import { Gate, type Can } from "./kit";
import styles from "./comms.module.css";

export function CommunicationsPage<T>({ title, support, permission, load, children }: {
  title: string; support: string; permission: string;
  /** Must be stable between renders. */
  load: () => Promise<T>;
  children: (data: T, can: Can, reload: () => Promise<void>) => ReactNode;
}) {
  const router = useRouter();
  const [permissions, setPermissions] = useState<string[] | null>(null);
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const can: Can = (key) => !!permissions?.includes(key);
  // A failed re-read is reported apart from the command before it.
  const reload = useCallback(async () => {
    try {
      setData(await load());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [load]);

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
      if (granted.includes(permission)) await reload();
    })();
  }, [router, permission, reload]);

  const loading = <p role="status">در حال بارگذاری…</p>;
  return (
    <AdminShell title={title} support={support}>
      <Head><title>{title}</title></Head>
      {permissions === null ? loading : (
        <Gate allowed={can(permission)} permission={permission}>
          <div className={styles.stack}>
            {failed ? <StatusBanner tone="error">سرویس ارتباطات پاسخ نداد. اطلاعات خوانده نشد.</StatusBanner> : null}
            {data === null ? (failed ? null : loading) : children(data, can, reload)}
          </div>
        </Gate>
      )}
    </AdminShell>
  );
}
